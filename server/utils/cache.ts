import { createHash } from "node:crypto";

export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Stored responses not seen for this long are deleted whenever a new distinct
 * response is stored for the same request.
 *
 * Responses are deduplicated by content (see cacheResponse), so a request holds
 * at most one row per distinct body it has ever returned, and `createdAt` means
 * "last time this exact response was seen". There is deliberately no cap on the
 * number of rows: a count limit would let a run of small unhelpful responses
 * (e.g. a closed pub's empty menu) push out the last useful one.
 */
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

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
 * key order, so hashing a body needs this to be stable.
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
  // original implementation ({"body":"","method":...,"url":...}), so existing
  // cached rows keep matching.
  const canonical = stableStringify({
    body: body ?? "",
    method: method.toUpperCase(),
    url: normaliseUrl(url),
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Identifies a response's content (status + body) independent of key order. */
function makeBodyHash(status: number, body: unknown): string {
  return createHash("sha256")
    .update(`${status}:${stableStringify(body)}`)
    .digest("hex");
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

/** The most recent response younger than maxAgeMs, useful or not. */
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

/**
 * Lazily yields stored responses for a request, newest first, restricted to
 * the given createdAt range. Rows are read one at a time, so a caller that
 * stops early (as soon as it finds a useful response) never loads the rest.
 */
async function* cachedHistory(
  requestHash: string,
  range: { gte?: Date; lt?: Date },
): AsyncGenerator<CachedResponseData> {
  for (let skip = 0; ; skip++) {
    const row = await prisma.cachedResponse.findFirst({
      where: { cachedRequest: { requestHash }, createdAt: range },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
    });
    if (!row) return;
    yield toResponseData(row);
  }
}

/**
 * Fetches a response with staleness-aware fallback logic, delegating the
 * "is this response useful?" decision to the caller via `isUseful`.
 *
 * 1. Walk stored responses younger than maxAgeMs, newest first, and return the
 *    first useful one.
 * 2. Otherwise fetch fresh. If useful, return it.
 * 3. If the fetch threw or wasn't useful, carry on walking stored responses
 *    older than maxAgeMs, newest first, and return the first useful one.
 * 4. If nothing is useful anywhere, return the fresh response, else the newest
 *    stored response, else rethrow the fetch error.
 */
export async function getCachedResponseWithFallback(
  request: CachedRequestInit,
  fetchFresh: () => Promise<CachedResponseData>,
  isUseful: (response: CachedResponseData) => Promise<boolean>,
  maxAgeMs: number = CACHE_MAX_AGE_MS,
): Promise<CachedResponseData> {
  const requestHash = makeRequestHash(request);
  const cutoff = new Date(Date.now() - maxAgeMs);
  let newest: CachedResponseData | null = null;

  // 1. Recent history.
  for await (const entry of cachedHistory(requestHash, { gte: cutoff })) {
    newest ??= entry;
    if (await isUseful(entry)) return entry;
  }

  // 2. Fresh fetch. (The fetcher also writes to the cache, which may bump a
  // row's createdAt past the cutoff; that's fine, because a bumped row has the
  // same content as `fresh`, which we've already judged.)
  let fresh: CachedResponseData | null = null;
  let fetchError: unknown = null;
  try {
    fresh = await fetchFresh();
    if (await isUseful(fresh)) return fresh;
  } catch (err) {
    fetchError = err;
    console.error(
      `Fresh fetch failed for ${request.url}; falling back to older cache entries`,
      err,
    );
  }

  // 3. Older history, picking up where phase 1 left off.
  for await (const entry of cachedHistory(requestHash, { lt: cutoff })) {
    newest ??= entry;
    if (await isUseful(entry)) return entry;
  }

  // 4. Nothing useful anywhere.
  const fallback = fresh ?? newest;
  if (fallback) return fallback;

  throw fetchError ?? new Error(`No response available for ${request.url}`);
}

/**
 * Stores a response, deduplicated by content. If this exact response (same
 * status and body) is already stored for the request, its timestamp is bumped
 * instead of inserting a duplicate; otherwise a new row is inserted. Rows not
 * seen within RETENTION_MS are pruned after an insert.
 *
 * Requires CachedResponse.bodyHash and @@unique([requestId, bodyHash]).
 */
export async function cacheResponse(
  request: CachedRequestInit,
  response: Omit<CachedResponseData, "createdAt">,
): Promise<void> {
  const requestHash = makeRequestHash(request);
  const bodyHash = makeBodyHash(response.status, response.body);

  const cachedRequest = await prisma.cachedRequest.upsert({
    where: { requestHash },
    update: {},
    create: {
      requestHash,
      method: request.method.toUpperCase(),
      url: request.url,
    },
  });

  // Already stored? Just mark it as seen again.
  const { count } = await prisma.cachedResponse.updateMany({
    where: { requestId: cachedRequest.id, bodyHash },
    data: { createdAt: new Date() },
  });
  if (count > 0) return;

  try {
    await prisma.cachedResponse.create({
      data: {
        requestId: cachedRequest.id,
        bodyHash,
        statusCode: response.status,
        headers: response.headers,
        body: response.body as object,
      },
    });
  } catch (err) {
    // Unique violation: a concurrent request stored the same content first.
    if ((err as { code?: string }).code === "P2002") return;
    throw err;
  }

  // Housekeeping: a failure here must never fail the request.
  try {
    await prisma.cachedResponse.deleteMany({
      where: {
        requestId: cachedRequest.id,
        createdAt: { lt: new Date(Date.now() - RETENTION_MS) },
      },
    });
  } catch (err) {
    console.error(`Failed to prune cache history for ${request.url}`, err);
  }
}