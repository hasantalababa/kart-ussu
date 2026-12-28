const CACHE_NAME = "kart-ussu-v14";
const FONT_CACHE = "kart-ussu-fonts-v1";
const ASSETS = [
  "./",
  "./index.html",
  "./widget.html",
  "./styles.min.css?v=14",
  "./fsrs.min.js?v=14",
  "./scratchpad.min.js?v=14",
  "./stats.min.js?v=14",
  "./widget-bridge.min.js?v=14",
  "./app.min.js?v=14",
  "./manifest.webmanifest?v=14",
  "./icon.svg?v=14",
  "./icon-192.png?v=14",
  "./icon-512.png?v=14",
  "./apple-touch-icon.png?v=14"
];

function fetchWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error("timeout")); }
    }, ms);
    fetch(request).then(
      (res) => {
        if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
      },
      (err) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(err); }
      }
    );
  });
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== FONT_CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  // Google Fonts: cache-first with safe offline fallback
  if (url.origin === "https://fonts.googleapis.com" || url.origin === "https://fonts.gstatic.com") {
    event.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetchWithTimeout(event.request, 4000).then((res) => {
            if (res && (res.status === 200 || res.type === "opaque")) {
              cache.put(event.request, res.clone());
            }
            return res;
          }).catch(() => cached || new Response("", { status: 503 }));
        })
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Version-pinned immutable bundles (?v=N): instant cache-first
  if ((url.pathname.endsWith(".min.js") || url.pathname.endsWith(".min.css")) && url.searchParams.has("v")) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        }).catch(() => new Response("", { status: 503 }));
      })
    );
    return;
  }

  // Encrypted data, manifest & HTML shells: network-first with 3.5s timeout + offline navigation fallback
  const isNavOrData =
    event.request.mode === "navigate" ||
    url.pathname.endsWith(".json") ||
    url.pathname.endsWith(".webmanifest") ||
    url.pathname.endsWith("/") ||
    url.pathname.endsWith(".html");
  if (isNavOrData) {
    event.respondWith(
      fetchWithTimeout(event.request, 3500)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(event.request, { ignoreSearch: true }).then((m) => {
            if (m) return m;
            if (event.request.mode === "navigate") {
              return caches.match("./index.html");
            }
            return new Response("", { status: 503 });
          }).then((r) => r || new Response("", { status: 503 }))
        )
    );
    return;
  }

  // Static icons & manifest: stale-while-revalidate with safe fallback
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const net = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached || new Response("", { status: 503 }));
      return cached || net;
    })
  );
});
