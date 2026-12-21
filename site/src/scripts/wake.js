// Recipe pages keep the screen awake while they're open, so a recipe can be cooked from without
// the phone locking. Browsers let go of the lock whenever the page is hidden, so it's asked for
// again each time the page shows. Safari (iPhone and Home Screen apps included) only grants it
// during a tap or key press, so on an iPhone it starts at the first tap on each recipe page; after
// that, Safari allows the request again when the page comes back into view. Where the browser has
// no wake lock, or refuses one (Low Power Mode, battery saver), the page works as before.
if ('wakeLock' in navigator) {
  let lock = null;
  const keep = () => {
    if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    try {
      navigator.wakeLock.request('screen').then((l) => { lock = l; }, () => {});
    } catch {}
  };
  addEventListener('pageshow', keep);
  document.addEventListener('visibilitychange', keep);
  // pointerup and touchend are the events a tap gives Safari permission in (touchend also follows a
  // scroll, which Safari refuses quietly). With a lock held, each of these does nothing.
  for (const type of ['pointerup', 'touchend', 'keydown']) document.addEventListener(type, keep, { capture: true, passive: true });
}
