// Cleans up after the Grocery List page, removed in December 2026. Its service worker, installed at
// this address, showed a saved copy whenever the page couldn't load, so the old page would keep
// coming back on a phone that has it. The browser looks here for a new version when that page is
// opened; this one deletes the saved copy and removes itself, so the next visit gets the site's
// "not found" page. It fetches nothing while installing, since a failed install would leave the old
// worker in place. With an expired sign-in the browser can't fetch this file, so the cleanup waits
// for the next visit after signing in. Delete this folder once /grocery-list/ shows "not found" in
// every browser and home-screen app that opened the old page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('grocery-')).map((n) => caches.delete(n))))
      .finally(() => self.registration.unregister()),
  );
});
