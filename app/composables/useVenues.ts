import type { VenueSummary } from "~/types/drinks";

const MAX_AGE = 30 * 60 * 1000;
let inflight: Promise<void> | null = null; // client only

export function useVenues() {
  const venues = useState<VenueSummary[] | null>("venues", () => null);
  const lastFetched = useState("venues-last-fetched", () => 0);
  const failed = useState("venues-failed", () => false);

  const isStale = () => Date.now() - lastFetched.value > MAX_AGE;

  function load(): Promise<void> {
    if (import.meta.client && inflight) return inflight;
    const p = $fetch<VenueSummary[]>("/api/venues")
      .then((data) => {
        venues.value = data;
        lastFetched.value = Date.now();
        failed.value = false;
      })
      .catch(() => {
        failed.value = true; // keep any old data
      })
      .finally(() => {
        inflight = null;
      });
    if (import.meta.client) inflight = p;
    return p;
  }

  // Await on first load; otherwise return instantly and refresh in background.
  async function ensure() {
    if (!venues.value) return load();
    if (isStale()) void load();
  }

  // Background-only check, used by the timer.
  function revalidate() {
    if (venues.value && isStale()) void load();
  }

  // Forced, awaited (e.g. on a 404 miss, or debugging).
  const refresh = () => load();

  return { venues, failed, ensure, revalidate, refresh };
}