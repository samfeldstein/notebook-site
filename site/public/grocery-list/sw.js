// Keeps an offline copy of the grocery list page, so it still opens in a store with no signal.
// Its scope is /grocery-list/ (the Grocery List note), so it serves only that page and the files that page loads.
//
// The page and its build files are saved together: each time a fresh copy of the page arrives, the
// worker saves the /_astro/ and /static/ files it names (and the fonts its CSS names) first, then
// the page, then drops files no longer named. If a file can't be fetched, the old copy stays whole.
// The worker saves the page once when it installs, since it starts after the first visit's load.
//
// The page: network first, with the saved copy used when the network fails, takes more than three
// seconds (one bar of signal), or answers with anything but a success (an expired Cloudflare Access
// sign-in redirects or gets a 403), so the list shows instead of a sign-in. Files under /_astro/ never
// change at a given address (their names carry a hash), so they come from the saved copy first;
// /static/ files (fonts) are fetched fresh when the page is saved, and served from the copy only
// when the network fails or answers with anything but a success.
const CACHE = 'grocery-v2';
const PAGE = '/grocery-list/';
const PATIENCE_MS = 3000;
// A save gives up on a file after this long, so one stalled request can't hold up later saves.
const SAVE_TIMEOUT_MS = 15000;
const fetchForSave = (path) => fetch(path, { signal: AbortSignal.timeout?.(SAVE_TIMEOUT_MS) });
const isBuildFile = (path) => path.startsWith('/_astro/') || path.startsWith('/static/');

const isHashed = (path) => path.startsWith('/_astro/');

// The build files a page or stylesheet names (links and url()), or a script imports, as same-origin
// paths. In a script only imports count, since its strings may hold href="${...}" templates.
const LINKS = /(?:href|src)="([^"]+)"|url\(["']?([^"')]+)["']?\)/g;
const IMPORTS = /(?<![\w$.])(?:from|import)\s*\(?\s*["']([^"']+\.js)["']/g;
function buildFiles(text, base) {
  const found = new Set();
  for (const m of text.matchAll(new URL(base).pathname.endsWith('.js') ? IMPORTS : LINKS)) {
    const ref = m[1] ?? m[2];
    if (ref.includes('${')) continue;
    const url = new URL(ref.replaceAll('&amp;', '&'), base);
    if (url.origin === location.origin && isBuildFile(url.pathname)) found.add(url.pathname);
  }
  return [...found];
}

async function savePage(res) {
  const cache = await caches.open(CACHE);
  const files = buildFiles(await res.clone().text(), res.url || location.origin + PAGE);
  const get = async (path) => {
    const hit = isHashed(path) && (await cache.match(path));
    if (hit) return hit;
    const fresh = await fetchForSave(path);
    if (!fresh.ok) throw new Error(`${path}: ${fresh.status}`);
    await cache.put(path, fresh.clone());
    return fresh;
  };
  // Stylesheets name fonts, and scripts may import other scripts, so follow those too.
  const all = new Set(files);
  for (const path of all) {
    const file = await get(path);
    if (/\.(?:css|js)$/.test(path)) for (const more of buildFiles(await file.clone().text(), location.origin + path)) all.add(more);
  }
  await cache.put(PAGE, res);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path !== PAGE && !all.has(path)) await cache.delete(req);
  }
}

// Saves run one at a time, so one can't drop files another is about to save its page with.
let saving = Promise.resolve();
const save = (res) => (saving = saving.catch(() => {}).then(() => savePage(res)));

// A failed first save fails the install, so a new worker never replaces an old one (and its copy)
// without a copy of its own; the browser tries again on a later visit.
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(fetchForSave(PAGE).then((res) => {
    if (!res.ok || res.type !== 'basic') throw new Error(`${PAGE}: ${res.status}`);
    return save(res);
  }));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('grocery-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const saved = (path) => caches.open(CACHE).then((c) => c.match(path));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (isHashed(url.pathname)) {
    e.respondWith(saved(url.pathname).then((hit) => hit ?? fetch(req)));
    return;
  }
  if (isBuildFile(url.pathname)) {
    e.respondWith(fetch(req).then(
      (res) => (res.ok ? res : saved(url.pathname).then((hit) => hit ?? res)),
      () => saved(url.pathname).then((hit) => hit ?? Response.error()),
    ));
    return;
  }
  if (req.mode !== 'navigate' || url.pathname !== PAGE) return;
  const network = fetch(req);
  // Keep the worker alive until the page is saved, even after a slow answer lost to the timer.
  e.waitUntil(network.then((res) => (res.ok && res.type === 'basic' ? save(res.clone()) : null)).catch(() => {}));
  e.respondWith(
    new Promise((resolve) => {
      let done = false;
      const finish = (res) => { if (!done) { done = true; resolve(res); } };
      const fallback = (res) => saved(PAGE).then((hit) => finish(hit ?? res ?? Response.error()));
      const timer = setTimeout(() => saved(PAGE).then((hit) => hit && finish(hit)), PATIENCE_MS);
      network.then(
        (res) => { clearTimeout(timer); res.ok ? finish(res) : fallback(res); },
        () => { clearTimeout(timer); fallback(); },
      );
    }),
  );
});
