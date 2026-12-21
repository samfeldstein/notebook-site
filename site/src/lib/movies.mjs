// The Movies page in the browser: filters, sorts, and picks among the list items the build
// rendered (pages/movies/index.astro, rows from lib/movie-rows.mjs). Pure functions take a list
// item's dataset (all strings); init wires them to the page. No imports, so it runs anywhere.

// The form's starting state; the build hides items that don't match it, so the first paint is right.
export const DEFAULTS = { q: '', view: 'want', genre: '', decade: '', kind: '', mine: false, sort: 'title' };

// Lowercase, accents and curly quotes plain, so "amelie" finds Amélie and a phone's ’ finds '.
export const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase();

// d.text is the item's folded searchable text (title, year, facts, and what Sam said, but not
// streaming check dates), added by init.
export function matches(d, s) {
  const words = fold(s.q).split(/\s+/).filter(Boolean);
  return (
    d.views.split(' ').includes(s.view || 'all') &&
    (!s.genre || d.genre === s.genre) &&
    (!s.decade || d.decade === s.decade) &&
    (!s.kind || d.kind === s.kind) &&
    (!s.mine || d.mine === 'yes') &&
    // A four-digit word is a year or part of a title (1917, Blade Runner 2049), never a date in
    // what Sam wrote ("added 2026-11-28").
    words.every((w) => (/^\d{4}$/.test(w) ? d.year === w || fold(d.sort).includes(w) : (d.text ?? '').includes(w)))
  );
}

const byTitle = (a, b) => a.sort.localeCompare(b.sort, 'en', { sensitivity: 'base' });
const byIndex = (a, b) => Number(a.i) - Number(b.i);
// Films with no year (or no rank) go last, whichever way the sort runs.
const byNumber = (key, dir) => (a, b) => (!a[key] - !b[key]) || dir * (Number(a[key]) - Number(b[key]));

// A total order for each Sort choice, ending in the file's order, so ties never move.
export function compare(sort) {
  const first = { new: byNumber('year', -1), old: byNumber('year', 1), rank: byNumber('rank', 1) }[sort];
  return (a, b) => (first ? first(a, b) : 0) || byTitle(a, b) || byNumber('year', 1)(a, b) || byIndex(a, b);
}

// The filters in the address: { view: 'favorite', sort: 'rank' } <-> "?view=favorite&sort=rank".
// options maps each menu to the values it offers; anything else, or an unknown key, is ignored,
// and a repeated key takes its last value the form offers.
export function stateFromSearch(search, options) {
  const s = { ...DEFAULTS };
  for (const [key, value] of new URLSearchParams(search)) {
    if (!Object.hasOwn(DEFAULTS, key)) continue;
    if (key === 'mine') s.mine = value === '1';
    else if (key === 'q') s.q = value;
    else if (Object.hasOwn(options, key) && options[key].includes(value)) s[key] = value;
  }
  return s;
}

export function searchFor(s) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(s)) if (value !== DEFAULTS[key]) q.set(key, value === true ? '1' : value);
  return q.toString() ? `?${q}` : '';
}

// Whether a filter under More filters is set, so it opens instead of hiding it.
export const moreIsSet = (s) => ['genre', 'decade', 'kind', 'mine', 'sort'].some((k) => s[k] !== DEFAULTS[k]);

// A random visible item, not the last pick when there's another to choose.
export function choosePick(visible, last, random) {
  const pool = visible.length > 1 ? visible.filter((item) => item !== last) : visible;
  return pool.length ? pool[Math.floor(random() * pool.length)] : null;
}

export function init({ document, location, history, random }) {
  const form = document.querySelector('[data-movies]');
  const list = document.querySelector('.movie-list');
  if (!form || !list) return;
  const items = [...list.children];
  for (const li of items) li.dataset.text = fold([li.dataset.year, ...[...li.querySelectorAll('.movie-title, .movie-fact, .movie-said, .movie-note')].map((e) => e.textContent)].join(' '));
  const count = document.querySelector('.movie-count');
  const none = document.querySelector('.movie-none');
  const output = form.querySelector('output');
  let applied = 'title';
  let last = null;
  let picked = null;

  const f = form.elements;
  const state = () => ({ q: f.q.value, view: f.view.value, genre: f.genre.value, decade: f.decade.value, kind: f.kind.value, mine: f.mine.checked, sort: f.sort.value });

  // The filters live in the address (?view=favorite&sort=rank), so Back from a film's note, or a
  // bookmark, comes back to the same view. Every control is set from it, defaults included, so a
  // browser-restored value can't disagree with the list.
  const options = Object.fromEntries(['view', 'genre', 'decade', 'kind', 'sort'].map((k) => [k, [...f[k].options].map((o) => o.value)]));
  const start = stateFromSearch(location.search, options);
  for (const [key, value] of Object.entries(start)) {
    if (key === 'mine') f.mine.checked = value;
    else f[key].value = value;
  }
  if (moreIsSet(start)) form.querySelector('details')?.setAttribute('open', '');

  function remember(s) {
    const search = searchFor(s);
    if (search === location.search) return;
    try {
      history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`);
    } catch {} // Safari limits how often the address can change; leaving the page catches up.
  }

  function clearPick() {
    if (!picked) return;
    picked.classList.remove('picked');
    if (picked.getAttribute('tabindex') === '-1') picked.removeAttribute('tabindex');
    picked = null;
    output.textContent = '';
  }

  function render() {
    const s = state();
    clearPick();
    let shown = 0;
    for (const li of items) {
      li.hidden = !matches(li.dataset, s);
      if (!li.hidden) shown++;
    }
    if (s.sort !== applied) {
      const order = compare(s.sort);
      for (const li of [...items].sort((a, b) => order(a.dataset, b.dataset))) list.append(li);
      applied = s.sort;
    }
    count.textContent = `${shown} ${shown === 1 ? 'film' : 'films'}`;
    none.hidden = shown > 0;
    none.textContent = ['No films match.', s.genre && 'Genre is known only for films on Movies I’ve Seen.', s.mine && 'Streaming is checked only for the watch list.'].filter(Boolean).join(' ');
    remember(s);
  }

  function pick() {
    const choice = choosePick(items.filter((li) => !li.hidden), last, random);
    clearPick();
    if (!choice) return;
    last = picked = choice;
    choice.classList.add('picked');
    const title = choice.querySelector('.movie-title');
    output.textContent = 'Picked: ';
    output.append(title.cloneNode(true));
    const link = title.tagName === 'A' ? title : null;
    if (!link) choice.setAttribute('tabindex', '-1');
    (link ?? choice).focus({ preventScroll: true });
    choice.scrollIntoView({ block: 'center' });
  }

  form.addEventListener('input', render);
  form.addEventListener('change', render);
  form.addEventListener('submit', (e) => e.preventDefault());
  form.querySelector('[data-pick]').addEventListener('click', pick);
  document.defaultView?.addEventListener('pagehide', () => remember(state()));
  render();
}
