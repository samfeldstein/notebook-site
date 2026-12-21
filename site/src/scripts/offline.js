// A page with a service worker beside it (public/<page>/sw.js; today only the Grocery List) keeps
// an offline copy, so it still opens in a store with no signal. The worker saves the copy and
// serves it; see its comments.
if ('serviceWorker' in navigator) navigator.serviceWorker.register(`${location.pathname}sw.js`).catch(() => {});
