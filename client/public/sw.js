/*
 * AudioWorld offline service worker.
 *
 * Deliberately minimal: it never precaches anything and never *writes* to the
 * cache on fetch. The only thing it does is serve a course's audio, map tiles and walk data
 * (and the app shell itself) from caches that the page explicitly filled via "Download for
 * offline" (see services/offline.ts). So the cache is bounded entirely by what the user chose to
 * download, and the SW can't silently bloat storage or shadow a fresh app deploy.
 *
 * Result: you load a walk at the trailhead with signal, tap Download, then keep
 * hearing sources and seeing the map as you walk through a dead zone.
 */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Which requests are eligible to be served from an offline pack.
function isPackable(url) {
  // OpenStreetMap tiles (the map) — served subdomain-less so the cached URL matches
  // exactly what Leaflet requests at runtime.
  if (url.host === 'tile.openstreetmap.org') return true;
  // Uploaded audio clips, wherever the API lives (same-origin in prod, :3001 in dev).
  if (url.pathname.startsWith('/uploads/')) return true;
  // Clips a walk links from elsewhere (https://…/clip.mp3) — the pack caches those too.
  if (/\.(mp3|wav|m4a|aac|ogg|oga|opus|webm|flac)$/i.test(url.pathname)) return true;
  return false;
}

// A walk's published version: fresh from the network when there is one, else the copy
// its offline pack saved, so the start page still opens in a dead zone.
function isWalk(url) {
  return (
    /^\/api\/courses\/[^/]+\/published$/.test(url.pathname) ||
    /^\/api\/courses\/by-(path|slug)\//.test(url.pathname)
  );
}

// Network first; the cached copy if the network fails, or is so slow ("connected" with no
// data at a trailhead) that waiting longer helps nobody. Without a cached copy it just waits.
function networkFirst(req, cacheKey, waitMs) {
  return caches.match(cacheKey, { ignoreVary: true }).then((hit) => {
    const net = fetch(req);
    if (!hit) return net;
    return new Promise((resolve) => {
      let done = false;
      const fallback = () => {
        if (!done) {
          done = true;
          resolve(hit);
        }
      };
      const timer = setTimeout(fallback, waitMs);
      net.then(
        (r) => {
          clearTimeout(timer);
          if (!done) {
            done = true;
            resolve(r);
          }
        },
        () => {
          clearTimeout(timer);
          fallback();
        }
      );
    });
  });
}

// A page load of the listener app (not the editor, the API or files).
function isAppPage(req, url) {
  return (
    req.mode === 'navigate' &&
    url.origin === self.location.origin &&
    !/^\/(admin|api|uploads)(\/|$)/.test(url.pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (isWalk(url)) {
    event.respondWith(networkFirst(req, req, 6000));
    return;
  }
  // Every app address (`/`, `/<user>/<slug>`) is the same index.html.
  if (isAppPage(req, url)) {
    event.respondWith(networkFirst(req, new URL('/', self.location.origin).href, 6000));
    return;
  }
  // The app's hashed JS/CSS never change under a name, so a saved copy is always right.
  if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req)));
    return;
  }
  if (!isPackable(url)) return;

  // Cache-first across every aw-pack-* cache, then fall through to the network. We do
  // NOT cache the network result here — only the explicit download populates the pack.
  event.respondWith(
    caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req))
  );
});
