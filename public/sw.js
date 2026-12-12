const CACHE = "apex-billing-v3";
const APP_SHELL = ["/", "/logo.webp", "/icon-192.png", "/apple-touch-icon.png", "/invoice-workspace.webp", "/manifest.webmanifest"];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_SHELL)).catch(() => undefined));
  self.skipWaiting();
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("apex-billing-") && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  // Never cache authenticated API calls, Supabase records, backup files, or cross-origin responses.
  if (request.method !== "GET" || url.origin !== self.location.origin || request.headers.has("authorization") || url.pathname.startsWith("/api/")) return;
  const navigation = request.mode === "navigate";
  const staticAsset = APP_SHELL.includes(url.pathname) && url.pathname !== "/" || url.pathname.startsWith("/_next/static/");
  if (!navigation && !staticAsset) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (staticAsset) {
      const cached = await cache.match(request);
      if (cached) return cached;
    }
    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic" && !/private|no-store/i.test(response.headers.get("cache-control") || "")) {
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return (await cache.match(request)) || (navigation ? await cache.match("/") : undefined) || Response.error();
    }
  })());
});