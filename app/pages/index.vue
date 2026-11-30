<script setup lang="ts">
import type { VenueSummary } from "~/types/drinks";
// ── SEO ────────────────────────────────────────────────────────────────────
useSeoMeta({
  title: "Pintchecker - Find the cheapest pint at Wetherspoons",
  description:
    "Find the cheapest drinks at any Wetherspoons. Every drink ranked by cost per unit of alcohol.",
  ogTitle: "Pintchecker - Find the cheapest pint at Wetherspoons",
  ogDescription:
    "Find the cheapest drinks at any Wetherspoons. Every drink ranked by cost per unit of alcohol.",
  ogUrl: "https://pintchecker.co.uk/",
  twitterTitle: "Pintchecker - Find the cheapest pint at Wetherspoons",
  twitterDescription:
    "Find the cheapest drinks at any Wetherspoons. Every drink ranked by cost per unit of alcohol.",
});
useHead({ link: [{ rel: "canonical", href: "https://pintchecker.co.uk/" }] });
defineOgImage(
  "PintChecker",
  {
    title: "Find the cheapest pint.",
    description: "Every drink, ranked by cost per unit of alcohol.",
  },
  [
    { key: "og" },
    // Square for WhatsApp
    { key: "whatsapp", width: 800, height: 800 },
  ],
);

const { data: venues } = await useFetch<VenueSummary[]>(
  "/api/venues",
  {
    default: () => [],
  },
);

</script>

<template>
  <main class="min-h-dvh">
    <VenueSearch :venues="venues" />
  </main>
</template>
