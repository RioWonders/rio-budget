// Offline support. App files are fetched network-first (so updates show up
// right away) and fall back to the cached copy when offline or slow.
// Food-database and Claude API requests are never cached here.
// Bump CACHE when files in vendor/ change.

const CACHE = "rio-nutrition-v1";
const CORE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/app.js",
  "./js/ai.js",
  "./js/charts.js",
  "./js/dates.js",
  "./js/db.js",
  "./js/foodapi.js",
  "./js/goals.js",
  "./js/nutrients.js",
  "./js/scanner.js",
  "./js/state.js",
  "./js/ui.js",
  "./js/views/add.js",
  "./js/views/diary.js",
  "./js/views/food.js",
  "./js/views/foods.js",
  "./js/views/settings.js",
  "./js/views/trends.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("rio-nutrition-") && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") self.skipWaiting();
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // Large vendor bundles only change with a new CACHE version: cache-first.
      if (url.pathname.includes("/vendor/")) {
        const hit = await cache.match(req);
        if (hit) return hit;
      }
      const network = fetch(req).then((res) => {
        if (res.ok && res.type === "basic") cache.put(req, res.clone());
        return res;
      });
      try {
        return await Promise.race([network, timeout(3500)]);
      } catch {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") {
          const shell = await cache.match("./index.html");
          if (shell) return shell;
        }
        return network; // let the original error surface
      }
    })(),
  );
});
