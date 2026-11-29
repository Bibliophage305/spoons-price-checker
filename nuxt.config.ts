import tailwindcss from "@tailwindcss/vite";

export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  devtools: { enabled: true },
  css: ["~/assets/css/main.css"],
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      include: [
        "@unhead/schema-org/vue",
        "@vue/devtools-core",
        "@vue/devtools-kit",
      ],
    },
  },
  modules: [
    "@nuxt/scripts",
    "@nuxtjs/robots",
    "@nuxtjs/sitemap",
    "nuxt-schema-org",
    "nuxt-seo-utils",
    "nuxt-og-image",
    "@nuxt/fonts",
    "@nuxt/icon",
  ],
  routeRules: {
    // ── API: venue list (barely changes) ──────────────────────────────
    "/api/venues": {
      headers: {
        // Browsers: always revalidate (cheap, served from the edge)
        "Cache-Control": "public, max-age=0, must-revalidate",
        // Cloudflare (and any other CDN between Vercel and the browser)
        "CDN-Cache-Control": "public, max-age=43200, stale-while-revalidate=86400",
        // Vercel only; stripped before it reaches the client
        "Vercel-CDN-Cache-Control": "public, s-maxage=43200, stale-while-revalidate=86400",
      },
    },

    // ── API: drinks per venue (prices matter more) ────────────────────
    "/api/venues/**": {
      headers: {
        "Cache-Control": "public, max-age=0, must-revalidate",
        // Cloudflare shorter than Vercel so stacked caches don't double the staleness
        "CDN-Cache-Control": "public, max-age=900, stale-while-revalidate=86400",
        "Vercel-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    },

    // ── Pages (SSR bypasses the API caches, so the HTML needs its own) ─
    "/": { isr: 43200 },
    "/about": { prerender: true }, // fully static, so no regeneration needed
    "/venue/**": { isr: 3600 },

    // ── Redirects ─────────────────────────────────────────────────────
    "/support": {
      redirect: {
        to: "https://buymeacoffee.com/bibliophage305",
        statusCode: 302,
      },
    },
  },
  fonts: {
    families: [
      {
        name: "Playfair Display",
        weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
        global: true,
      },
      {
        name: "Inter",
        weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
        global: true,
      },
      {
        name: "Noto Sans",
        weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
        global: true,
      },
      {
        name: "Roboto",
        weights: [100, 200, 300, 400, 500, 600, 700, 800, 900],
        global: true,
      },
    ],
  },
  $production: {
    scripts: {
      registry: {
        clarity: {
          trigger: "onNuxtReady",
        },
      },
    },
  },
});