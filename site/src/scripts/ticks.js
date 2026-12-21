// Task items (`- [ ]` in a note) can be ticked on the page. Ticks stay on this device, in
// localStorage under the page's path, and only for boxes that differ from the note, matched by the
// item's text (a second item with the same text is "Text #2"). An item whose text changes in the
// note loses its tick; one the note now marks the same way is dropped from the record. Reset puts
// every box back to the note. Without JavaScript the boxes stay disabled, so nothing pretends to save.
// A note with a `cleared:` date (the Grocery List, after each trip) passes it as the bar's
// data-epoch; ticks saved under another one are from an earlier trip and are dropped.
const boxes = [...document.querySelectorAll('.prose li.task > label > input, .prose li.task > p > label > input')];
const bar = document.querySelector('.ticks');
if (boxes.length && bar) {
  const key = `ticks:${location.pathname}`;
  const epoch = bar.dataset?.epoch ?? '';
  // Reading localStorage throws where the browser blocks it; then ticks last only for the visit.
  let store = null;
  try { store = localStorage; } catch {}
  let stored = {};
  try {
    const value = JSON.parse(store?.getItem(key) ?? '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) stored = value;
  } catch {}
  const storedEpoch = stored['@cleared'] ?? '';
  delete stored['@cleared'];
  if (storedEpoch !== epoch) stored = {};
  const saved = {};
  const write = () => {
    try {
      if (Object.keys(saved).length) store?.setItem(key, JSON.stringify(epoch ? { ...saved, '@cleared': epoch } : saved));
      else store?.removeItem(key);
    } catch {}
  };

  const seen = new Map();
  for (const box of boxes) {
    const text = box.parentElement.textContent.replace(/\s+/g, ' ').trim();
    const n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n);
    const name = n > 1 ? `${text} #${n}` : text;
    if (typeof stored[name] === 'boolean' && stored[name] !== box.defaultChecked) saved[name] = stored[name];
    // Every box is set, so a tick the browser restored from its form memory can't outlive a Reset.
    box.checked = name in saved ? saved[name] : box.defaultChecked;
    box.disabled = false;
    box.addEventListener('change', () => {
      if (box.checked === box.defaultChecked) delete saved[name];
      else saved[name] = box.checked;
      write();
    });
  }
  if (Object.keys(saved).length !== Object.keys(stored).length || storedEpoch !== epoch) write();

  bar.querySelector('button').addEventListener('click', () => {
    for (const box of boxes) box.checked = box.defaultChecked;
    for (const name of Object.keys(saved)) delete saved[name];
    write();
  });
  bar.hidden = false;
}
