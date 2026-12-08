const SHELL_CACHE = "llm-gateway-shell-v1";
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icon-192.png",
  "/icon-512.png",
];

function isApiOrUncacheableRequest(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/v1/") ||
    url.pathname === "/healthz" ||
    url.pathname === "/metrics"
  ) {
    return true;
  }
  if (
    request.headers.has("authorization") ||
    request.headers.has("x-api-key") ||
    request.headers.has("x-admin-token")
  ) {
    return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch(() => undefined),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never cache or intercept API calls, auth requests, or mutations
  if (isApiOrUncacheableRequest(request, url)) {
    return;
  }

  // App-shell navigations: network-first, falling back to cached shell when offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const contentType = res.headers.get("content-type") || "";
          if (res.ok && res.type === "basic" && contentType.includes("text/html")) {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((cache) => cache.put("/index.html", copy));
          }
          return res;
        })
        .catch(async () => {
          const cachedShell = (await caches.match("/index.html")) || (await caches.match("/"));
          if (cachedShell) return cachedShell;
          return new Response("Offline", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }),
    );
    return;
  }

  // Static shell assets (/assets/*, fonts, icons, manifest)
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((res) => {
          const contentType = res.headers.get("content-type") || "";
          if (res.ok && res.type === "basic" && !contentType.includes("application/json")) {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);

      return cached || networkFetch;
    }),
  );
});
