// The Recipes page's filters, in the browser: words, time, effort, and boxes that stack
// (lib/stack.mjs). They're kept in the address, like /recipes/?tag=italian&tag=one-pot, as on the
// Watchlist page. It runs in the browser, so it can't import anything from Node.
import { hasAll, tagsOf, offered, picked, setPicked, limitTo } from './stack.mjs';
import { fold, stateFromSearch, searchFor } from './entries.mjs';

export const DEFAULTS = { q: '', minutes: '', effort: '', tag: [] };

const labelsIn = (d) => d.tags.split(' ').filter(Boolean);

// d is a list item's dataset. Every filter set has to match.
export function matches(d, s) {
  return (
    fold(s.q).split(/\s+/).filter(Boolean).every((w) => d.text.includes(w)) &&
    hasAll(labelsIn(d), s.tag) &&
    (!s.minutes || (d.minutes !== '' && Number(d.minutes) <= Number(s.minutes))) &&
    (!s.effort || d.effort === s.effort)
  );
}

// The filters an address asks for. A tag with no box (an old link, or one that's no longer a tag)
// goes in the text box instead, which searches the ingredients and equipment too.
export function startFrom(search, options) {
  const s = stateFromSearch(search, options, DEFAULTS);
  const words = new URLSearchParams(search).getAll('tag').filter((t) => t && !options.tag.includes(t)).map((t) => t.replaceAll('-', ' '));
  return { ...s, q: [s.q, ...words].filter(Boolean).join(' ') };
}

export function init({ document, location, history }) {
  const form = document.querySelector('[data-recipes]');
  if (!form) return;
  const items = [...document.querySelectorAll('[data-item]')];
  const groups = [...document.querySelectorAll('[data-group]')];
  const count = document.querySelector('.entry-count');
  const none = document.querySelector('.entry-none');
  const f = form.elements;
  const values = (menu) => [...menu.options].map((o) => o.value);

  // Every control is set from the address, defaults included, so a browser-restored value can't
  // disagree with the list.
  const start = startFrom(location.search, { minutes: values(f.minutes), effort: values(f.effort), tag: offered(form, 'tag') });
  for (const k of ['q', 'minutes', 'effort']) f[k].value = start[k];
  setPicked(form, 'tag', start.tag);
  const named = form.querySelector('[data-picked]');
  const hint = named.textContent;

  const state = () => ({ q: f.q.value, minutes: f.minutes.value, effort: f.effort.value, tag: picked(form, 'tag') });

  function remember(s) {
    const search = searchFor(s, DEFAULTS);
    if (search === location.search) return;
    try {
      history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`);
    } catch {} // Safari limits how often the address can change; the next change, or leaving, catches up.
  }

  function render() {
    const s = state();
    for (const li of items) li.hidden = !matches(li.dataset, s);
    for (const g of groups) g.hidden = !g.querySelector('[data-item]:not([hidden])');
    const showing = items.filter((li) => !li.hidden);
    limitTo(form, 'tag', tagsOf(showing.map((li) => labelsIn(li.dataset))));
    count.textContent = `${showing.length} ${showing.length === 1 ? 'recipe' : 'recipes'}`;
    none.hidden = showing.length > 0;
    // The boxes stay folded when a link picks one, so the results are in view; the fold says what's picked.
    named.textContent = s.tag.length ? s.tag.join(', ').replaceAll('-', ' ') : hint;
    remember(s);
  }

  form.addEventListener('input', render);
  form.addEventListener('submit', (e) => e.preventDefault());
  document.defaultView?.addEventListener('pagehide', () => remember(state()));
  render();
}
