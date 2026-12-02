<script setup lang="ts">
import Fuse from "fuse.js";

import type { VenueSummary } from "~/types/drinks";
// Allow parent to pre-fill the search box (e.g. on the venue page)
const props = defineProps<{
  venues: VenueSummary[];
  initialQuery?: string;
}>();

const query = ref(props.initialQuery ?? "");

const selectedVenueRef = ref<number | null>(null);
const showDropdown = ref(false);

const normalise = (s: string) =>
  s.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ");

const fuse = computed(() => {
  const docs = (props.venues ?? []).map((venue: VenueSummary) => ({
    venue,
    search: normalise(
      `${venue.name} ${venue.address.town} ${venue.address.postcode}`,
    ),
  }));
  return new Fuse(docs, {
    keys: ["search"],
    threshold: 0.4,        // 0 = exact, 1 = match anything; tune this
    ignoreLocation: true,
    useExtendedSearch: true, // space-separated terms become AND
  });
});

const filtered = computed(() => {
  const q = normalise(query.value).trim();
  if (!q) return (props.venues ?? []).slice(0, 12);

  return fuse.value
    .search(q, { limit: 12 })
    .map((r) => r.item.venue);
});

function selectVenue(venue: VenueSummary) {
  navigateTo(`/venue/${venue.venueRef}`);
}

function onBlur() {
  setTimeout(() => {
    showDropdown.value = false;
  }, 150);
}
</script>

<template>
  <header class="flex flex-col items-center gap-6 px-6 pt-20 pb-16">
    <HeroHeading />

    <div class="relative w-full max-w-lg">
      <div class="relative flex items-center">
        <Icon name="material-symbols:search" class="text-muted pointer-events-none absolute left-4 h-4 w-4 shrink-0" />
        <input v-model="query" type="search" placeholder="Search by pub name, town or postcode…" autocomplete="off"
          spellcheck="false"
          class="text-cream placeholder:text-muted bg-search-bg border-border focus:border-amber w-full rounded-lg border border-solid p-4 pl-10 focus:outline-none"
          @input="showDropdown = true" @focus="showDropdown = true" @blur="onBlur"
          aria-label="Search for a Wetherspoons venue" aria-autocomplete="list"
          :aria-expanded="showDropdown && filtered.length > 0" />

        <Icon v-if="query" type="button" aria-label="Clear search" name="material-symbols:close"
          class="text-muted absolute right-4 h-4 w-4 shrink-0" @mousedown.prevent
          @click="query = ''; showDropdown = true" />
      </div>

      <ul v-if="showDropdown && filtered.length > 0"
        class="border-border bg-search-bg divide-border absolute z-50 mt-2 w-full divide-y divide-solid overflow-hidden rounded-lg border shadow-lg"
        role="listbox">
        <li v-for="venue in filtered" :key="venue.venueRef" role="option"
          class="hover:bg-bg-hover flex cursor-pointer items-baseline gap-2 px-4 py-3"
          @mousedown.prevent="selectVenue(venue)">
          <span class="text-cream flex-1 overflow-hidden text-sm font-medium text-ellipsis whitespace-nowrap">
            {{ venue.name }}
          </span>
          <span class="text-muted text-xs whitespace-nowrap">
            {{ venue.address.town }}, {{ venue.address.postcode }}
          </span>
        </li>
      </ul>

      <p v-if="query.length > 1 && filtered.length === 0 && !selectedVenueRef"
        class="text-muted mt-2 text-left text-sm">
        No venues found for "{{ query }}"
      </p>
    </div>

    <nav class="flex items-center gap-6 text-sm">
      <NuxtLink to="/about" class="text-muted hover:text-cream transition-colors">About</NuxtLink>
      <NuxtLink to="/support" class="text-amber hover:text-cream transition-colors">Support the site ☕</NuxtLink>
    </nav>
  </header>
</template>

<style scoped>
input[type="search"]::-webkit-search-cancel-button {
  -webkit-appearance: none;
  appearance: none;
}
</style>