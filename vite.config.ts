import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// Only this PR's Vercel preview uses the populated showcase at the root.
// Keep Vite's external script and style tags to respect the hosted CSP.
const previewDemo = process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "feature/investor-walkthrough";
if (previewDemo || process.env.VITE_SHOWCASE === "1") {
  process.env.VITE_SHOWCASE = "1";
  process.env.VITE_DEV_SWITCH = "0";
  process.env.VITE_SUPABASE_URL = "";
  process.env.VITE_SUPABASE_ANON_KEY = "";
  process.env.LIVEBOARD_PRO_CHECKOUT_URL = "";
  process.env.LIVEBOARD_ACCOUNTS = "0";
}
const artifact = previewDemo || !!process.env.ARTIFACT; // single-file build for a claude.ai artifact preview
const artifactPage = process.env.ARTIFACT_PAGE || "index"; // "classroom" builds the teacher side's preview instead

export default defineConfig({
  define: {
    "import.meta.env.VITE_ARTIFACT": JSON.stringify(artifact ? "1" : ""),
    // pilot mode (src/pilot.ts): not secrets, but kept off the VITE_ prefix, which is only for the Supabase URL and anon key
    __PILOT__: JSON.stringify(process.env.LIVEBOARD_PILOT === "1"),
    __FEEDBACK_URL__: JSON.stringify(process.env.LIVEBOARD_FEEDBACK_URL || ""),
    // LIVEBOARD_ACCOUNTS=0 hides sign-in (for a pilot without a sign-in email set up): notes stay on each device
    __ACCOUNTS__: JSON.stringify(process.env.LIVEBOARD_ACCOUNTS !== "0"),
    // LiveBoard Pro checkout (src/pro/plan.ts): a hosted checkout page. Unset, Pro is a free trial kept on the device.
    __PRO_CHECKOUT_URL__: JSON.stringify(process.env.LIVEBOARD_PRO_CHECKOUT_URL || ""),
    // the Pro test clock (?clock=, src/pro/plan.ts): never in a production deploy, nor with the dev switch off
    __TEST_CLOCK__: JSON.stringify(process.env.VERCEL_ENV !== "production" && process.env.VITE_DEV_SWITCH !== "0")
  },
  worker: { format: "es" },
  esbuild: { jsx: "automatic" },
  plugins: artifact ? [
    // the preview has no service worker; give the update hook an empty stand-in
    { name: "no-pwa", resolveId: (id: string) => (id === "virtual:pwa-register" ? "\0no-pwa" : null), load: (id: string) => (id === "\0no-pwa" ? "export const registerSW = () => () => Promise.resolve();" : null) }
  ] : [
    VitePWA({
      // Ask before updating, so a new version never reloads the page in the middle of typing.
      registerType: "prompt",
      injectRegister: null,
      includeAssets: ["favicon.svg", "icons/apple-touch-icon.png"],
      manifest: {
        name: "LiveBoard",
        short_name: "LiveBoard",
        description: "Study notes built around markers.",
        theme_color: "#5B4BFF",
        background_color: "#F4F2FF",
        display: "standalone",
        orientation: "any",
        start_url: "/",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/(privacy|terms|cookies|delete-account|licenses)\.html/, /^\/classroom\.html(?:[?#]|$)/], // the classroom is its own page, with or without ?view=…
        // Precache the app shell plus the calculator and PDF, PowerPoint and Word import, so they work offline on first use; diagrams are cached once used.
        globPatterns: ["index.html", "classroom.html", "assets/classroom-*.{js,css}", "assets/feedbackForm-*.{js,css}", "assets/index-*.{js,css}", "assets/main-*.{js,css}", "assets/mathWorker-*.js", "assets/pdf-*.js", "assets/office-*.js", "assets/pdf.worker.min-*.mjs", "*.{svg,png,webmanifest}", "icons/*.png", "assets/*-latin-*.woff2"],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        runtimeCaching: [
          { urlPattern: ({ url }) => url.pathname.startsWith("/assets/"), handler: "CacheFirst", options: { cacheName: "liveboard-assets", expiration: { maxEntries: 300 } } }
        ]
      }
    })
  ],
  server: {
    // During local dev, `vercel dev` serves /api. With plain `vite`, point this at a running `vercel dev`.
    proxy: { "/api/rooms": process.env.CLASSROOM_API_PROXY || "http://127.0.0.1:5173", ...(process.env.API_PROXY ? { "/api/marker": process.env.API_PROXY } : {}) }
  },
  build: artifact
    ? { target: "es2022", outDir: previewDemo ? "dist" : artifactPage === "classroom" ? "dist-artifact-classroom" : "dist-artifact", cssCodeSplit: false, assetsInlineLimit: 100_000_000, modulePreload: false, chunkSizeWarningLimit: 99999, rollupOptions: { ...(artifactPage === "classroom" ? { input: "classroom.html" } : {}), output: { inlineDynamicImports: true } } }
    : { target: "es2022", chunkSizeWarningLimit: 1600, rollupOptions: { input: { main: "index.html", classroom: "classroom.html" }, output: { chunkFileNames: c => (c.facadeModuleId?.endsWith("/src/office/index.ts") ? "assets/office-[hash].js" : "assets/[name]-[hash].js") } } }
});
