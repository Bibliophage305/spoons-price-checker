<script setup lang="ts">
import { type VenueResult } from "~/types/drinks";

interface VenueSummary {
  venueRef: number;
  name: string;
  address: { town: string; postcode: string };
}

const route = useRoute();
const venueRef = parseInt(route.params.venueRef as string);

// Venue name + address come from the cached summary list. Awaited so the
// server-rendered (and ISR-cached) HTML has the right title, OG tags and heading.
const { data: venues } = await useFetch<VenueSummary[]>("/api/venues");
const summary = computed(() =>
  venues.value?.find((v) => v.venueRef === venueRef),
);

// Unknown venue → real 404, so ISR/CDNs don't cache an error page as a 200.
// Only when the list actually loaded; a failed list fetch shouldn't 404.
if (isNaN(venueRef) || (venues.value && !summary.value)) {
  throw createError({
    statusCode: 404,
    statusMessage: "Venue not found",
    fatal: true,
  });
}

const venueName = computed(() => summary.value?.name ?? "");
const venueAddress = computed(() =>
  summary.value
    ? `${summary.value.address.town}, ${summary.value.address.postcode}`
    : "",
);

// Drinks are fetched client-side only. A server-side fetch blocks the whole
// render (awaited or not), so a cache miss would freeze the page while the
// menu chain loads. The browser calls /api/venues/:ref, which is CDN-cached.
const {
  data: result,
  status,
  error,
} = useFetch<VenueResult>(`/api/venues/${venueRef}`, {
  server: false,
  lazy: true,
});

// With server: false, status is "idle" during SSR, so treat idle as loading
// to render the spinner in the server HTML (and avoid a hydration mismatch).
const loading = computed(
  () => status.value === "pending" || status.value === "idle",
);
const errorMessage = computed(() =>
  error.value
    ? "Could not load drinks for this venue. It may be closed or have no menu available."
    : null,
);

const seoTitle = computed(() =>
  venueName.value ? `${venueName.value} — Pintchecker` : "Pintchecker",
);
const seoDescription = computed(() =>
  venueName.value
    ? `Find the cheapest drinks at ${venueName.value}. Every drink ranked by cost per unit of alcohol.`
    : "Find the cheapest drinks at any Wetherspoons. Every drink ranked by cost per unit of alcohol.",
);

useSeoMeta({
  title: seoTitle,
  description: seoDescription,
  ogTitle: seoTitle,
  ogDescription: seoDescription,
  ogUrl: `https://pintchecker.co.uk/venue/${venueRef}`,
});
useHead({
  link: [
    { rel: "canonical", href: `https://pintchecker.co.uk/venue/${venueRef}` },
  ],
});
defineOgImage("PintChecker", {
  title: computed(() => venueName.value || "Find the cheapest pint."),
  description: "Find the cheapest drink, ranked by cost per unit of alcohol.",
});
</script>

<template>
  <main class="min-h-dvh">
    <VenueSearch :initialQuery="venueName" />

    <DrinkResults
      :result="result ?? null"
      :loading="loading"
      :error="errorMessage"
    >
      <template #venue-name>
        <h2 class="font-display text-cream text-2xl leading-tight font-bold">
          {{ venueName }}
          <span
            v-if="venueAddress"
            class="text-muted ml-1 text-lg font-normal text-nowrap"
            >{{ venueAddress }}</span
          >
        </h2>
      </template>
    </DrinkResults>
  </main>
</template>