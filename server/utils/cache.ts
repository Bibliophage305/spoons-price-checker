import { createHash } from "node:crypto";

export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * How many responses we keep per request. Used both to prune old rows after a
 * write and to cap the history scan in the fallback path, so we never load an
 * unbounded number of (large) menu bodies into memory.
 */
const HISTORY_LIMIT = 5;

interface CachedRequestInit {
  method: string;
  url: string;
  body?: Record<string, unknown> | null;
}

export interface CachedResponseData {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  createdAt: Date;
}

/**
 * JSON.stringify with object keys sorted at every level, so two structurally
 * equal values always serialise identically. Postgres jsonb does not preserve
 * key order, so comparing a body read back from the DB against a freshly
 * fetched one needs this.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

/** Sorts query params so ?a=1&b=2 and ?b=2&a=1 hash identically. */
function normaliseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.searchParams.sort();
    return url.toString();
  } catch {
    return raw;
  }
}

function makeRequestHash({ method, url, body }: CachedRequestInit): string {
  // For body-less requests this produces the same canonical string as the
  // previous implementation ({"body":"","method":...,"url":...}), so existing
  // cached rows keep matching.
  const canonical = stableStringify({
    body: body ?? "",
    method: method.toUpperCase(),
    url: normaliseUrl(url),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function toResponseData(row: {
  statusCode: number;
  headers: unknown;
  body: unknown;
  createdAt: Date;
}): CachedResponseData {
  return {
    status: row.statusCode,
    headers: row.headers as Record<string, string>,
    body: row.body,
    createdAt: row.createdAt,
  };
}

export async function getCachedResponse(
  request: CachedRequestInit,
  maxAgeMs: number,
): Promise<CachedResponseData | null> {
  const requestHash = makeRequestHash(request);

  const cached = await prisma.cachedResponse.findFirst({
    where: {
      cachedRequest: { requestHash },
      createdAt: { gte: new Date(Date.now() - maxAgeMs) },
    },
    orderBy: { createdAt: "desc" },
  });

  return cached ? toResponseData(cached) : null;
}

/** Most recent responses for a request, newest first, capped at `limit`. */
export async function getAllCachedResponses(
  request: CachedRequestInit,
  limit: number = HISTORY_LIMIT,
): Promise<CachedResponseData[]> {
  const requestHash = makeRequestHash(request);

  const responses = await prisma.cachedResponse.findMany({
    where: { cachedRequest: { requestHash } },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return responses.map(toResponseData);
}

/**
 * Fetches a response with staleness-aware fallback logic, delegating the
 * "is this response useful?" decision to the caller via `isUseful`.
 *
 * 1. Return the most recent cached response younger than maxAgeMs if useful.
 * 2. Otherwise fetch fresh. If useful, return it.
 * 3. If the fetch throws, or the result isn't useful, return the youngest
 *    cached response (within the history limit) that is useful, regardless of age.
 * 4. If nothing is useful, return the youngest cached entry unconditionally,
 *    or the fresh response if there is no history.
 * 5. If the fetch failed and there is no history at all, rethrow the fetch error.
 */
export async function getCachedResponseWithFallback(
  request: CachedRequestInit,
  fetchFresh: () => Promise<CachedResponseData>,
  isUseful: (response: CachedResponseData) => Promise<boolean>,
  maxAgeMs: number = CACHE_MAX_AGE_MS,
): Promise<CachedResponseData> {
  const recent = await getCachedResponse(request, maxAgeMs);
  if (recent && (await isUseful(recent))) return recent;

  let fresh: CachedResponseData | null = null;
  let fetchError: unknown = null;
  try {
    fresh = await fetchFresh();
    if (await isUseful(fresh)) return fresh;
  } catch (err) {
    fetchError = err;
    console.error(
      `Fresh fetch failed for ${request.url}; falling back to cached history`,
      err,
    );
  }

  const history = await getAllCachedResponses(request);
  for (const entry of history) {
    if (await isUseful(entry)) return entry;
  }

  const fallback = history[0] ?? fresh;
  if (fallback) return fallback;

  throw fetchError ?? new Error(`No response available for ${request.url}`);
}

/**
 * Stores a response. If it is identical to the latest stored response for
 * this request (same status and body), the existing row's timestamp is bumped
 * instead of inserting a duplicate, so `createdAt` means "last confirmed
 * current". Otherwise a new row is inserted and old history is pruned.
 */
export async function cacheResponse(
  request: CachedRequestInit,
  response: Omit<CachedResponseData, "createdAt">,
): Promise<void> {
  const requestHash = makeRequestHash(request);

  const cachedRequest = await prisma.cachedRequest.upsert({
    where: { requestHash },
    update: {},
    create: {
      requestHash,
      method: request.method.toUpperCase(),
      url: request.url,
    },
  });

  const latest = await prisma.cachedResponse.findFirst({
    where: { requestId: cachedRequest.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, statusCode: true, body: true },
  });

  if (
    latest &&
    latest.statusCode === response.status &&
    stableStringify(latest.body) === stableStringify(response.body)
  ) {
    await prisma.cachedResponse.update({
      where: { id: latest.id },
      data: { createdAt: new Date() },
    });
    return;
  }

  await prisma.cachedResponse.create({
    data: {
      requestId: cachedRequest.id,
      statusCode: response.status,
      headers: response.headers,
      body: response.body as object,
    },
  });

  // Pruning is housekeeping: a failure here must never fail the request.
  try {
    const keep = await prisma.cachedResponse.findMany({
      where: { requestId: cachedRequest.id },
      orderBy: { createdAt: "desc" },
      take: HISTORY_LIMIT,
      select: { id: true },
    });
    await prisma.cachedResponse.deleteMany({
      where: {
        requestId: cachedRequest.id,
        id: { notIn: keep.map((r) => r.id) },
      },
    });
  } catch (err) {
    console.error(`Failed to prune cache history for ${request.url}`, err);
  }
}