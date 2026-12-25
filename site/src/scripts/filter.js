// Filters a list as you type. Items are [data-item] elements inside [data-group] sections; a section
// with nothing left showing is hidden. (The Recipes page has its own, lib/recipe-filters.mjs.)
const input = document.querySelector('[data-filter]');
const items = [...document.querySelectorAll('[data-item]')];
const groups = [...document.querySelectorAll('[data-group]')];
const none = document.querySelector('.none');
const az = document.querySelector('.az');

function apply() {
  const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const item of items) {
    const ok = words.every((w) => item.dataset.text.includes(w));
    item.hidden = !ok;
    if (ok) shown++;
  }
  for (const g of groups) g.hidden = !g.querySelector('[data-item]:not([hidden])');
  // The notes index's A to Z row: letters whose section is hidden can't be jumped to.
  if (az) for (const a of az.querySelectorAll('a')) a.toggleAttribute('aria-disabled', !!document.querySelector(`${a.hash}`)?.closest('[data-group]')?.hidden);
  if (none) none.hidden = shown > 0;
}

input.addEventListener('input', apply);
apply();
