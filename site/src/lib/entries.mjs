// The filters on the Watchlist page and on Reading List, in the browser: they filter, sort, and pick
// among the list items the build rendered (components/EntryList.astro, rows from lib/movie-rows.mjs
// and lib/book-rows.mjs). Pure functions take a list item's dataset (all strings); init wires them
// to the page. It runs in the browser and at build.
import { hasAll, tagsOf, offered, picked as pickedIn, setPicked, limitTo } from './stack.mjs';

// What each page's form starts with, which is also the list of controls it has, and what it calls
// its entries. The build hides items that don't match the defaults, so the first paint is right. A
// list (genre) is a filter that stacks: any number can be picked, and an entry needs all of them.
export const PAGES = {
  films: { one: 'title', many: 'titles', defaults: { q: '', view: 'want', decade: '', kind: '', mine: false, sort: 'title', genre: [] } },
  books: { one: 'book', many: 'books', defaults: { q: '', view: 'to-read', kind: '', genre: [] } },
};

export const genresIn = (d) => d.genres.split('; ').filter(Boolean);
const isDefault = (value, normal) => (Array.isArray(normal) ? value.length === 0 : value === normal);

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
// Every filter set has to match.
export function matches(d, s) {
  const words = fold(s.q).split(/\s+/).filter(Boolean);
  return (
    d.views.split(' ').includes(s.view || 'all') &&
    hasAll(genresIn(d), s.genre) &&
    (!s.decade || d.decade === s.decade) &&
    (!s.kind || d.kind === s.kind) &&
    (!s.mine || d.mine === 'yes') &&
    // A four-digit word is a year or part of a title (1917, Blade Runner 2049), never a date in
    // what Sam wrote ("added 2026-11-28"). It can be in parentheses, as titles are written: (1979).
    // Books have no year, so for them it's a word like any other ("the 1981 radio drama").
    words.every((w) => {
      const [, year] = w.match(/^\(?(\d{4})\)?$/) ?? [];
      return year ? d.year === year || fold(d.sort).includes(year) || (d.year === undefined && (d.text ?? '').includes(year)) : (d.text ?? '').includes(w);
    })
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
// options maps each menu to the values it offers; anything else, or an unknown key, is ignored.
// Each genre picked is its own genre=, and any other repeated key takes its last value offered.
export function stateFromSearch(search, options, defaults) {
  const s = { ...defaults };
  for (const [key, value] of new URLSearchParams(search)) {
    if (!Object.hasOwn(defaults, key)) continue;
    if (key === 'mine') s.mine = value === '1';
    else if (key === 'q') s.q = value;
    else if (!Object.hasOwn(options, key) || !options[key].includes(value)) continue;
    else if (Array.isArray(defaults[key])) s[key] = [...new Set([...s[key], value])];
    else s[key] = value;
  }
  return s;
}

export function searchFor(s, defaults) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(s)) {
    if (isDefault(value, defaults[key])) continue;
    for (const v of [value].flat()) q.append(key, v === true ? '1' : v);
  }
  return q.toString() ? `?${q}` : '';
}

// Where a search result for one of these pages should go. A search for the page itself opens it as
// usual. One that found a title on its list opens it on Everything, filtered to the words that
// aren't in the page's own name, since the usual view may hide that title. Words that aren't together
// in one line of the list (they're in a heading, or a link's address) open the page as usual too.
export function resultUrl(e, query) {
  const own = fold([e.title, ...e.aliases, ...e.tags, e.summary].join(' '));
  const words = fold(query).split(/\s+/).filter((w) => w && !w.split('|').some((alt) => alt && own.includes(alt)));
  const has = (text, w) => w.split('|').some((alt) => alt && text.includes(alt));
  // Without what the page's rows leave out of their searched text.
  const lines = fold(e.body)
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/: nothing listed in the us$| \(corrected by hand: .*\)$/gm, '')
    .split('\n')
    .filter((line) => line.startsWith('- '));
  if (!words.length || !lines.some((line) => words.every((w) => has(line, w)))) return e.url;
  // The page's own text box has no alternatives (a|b), so those show the whole list.
  const q = words.some((w) => w.includes('|')) ? '' : words.join(' ');
  return `${e.url}?${new URLSearchParams({ ...(q && { q }), view: 'all' })}`;
}

// Whether a filter under More filters is set, so it opens instead of hiding it.
export const moreIsSet = (s, defaults) => Object.keys(defaults).some((k) => !['q', 'view'].includes(k) && !isDefault(s[k], defaults[k]));

// What to say when nothing shows: a list with nothing on it is different from filters that miss.
export function emptyText(page, s) {
  const { defaults, many } = PAGES[page];
  if (Object.keys(defaults).every((k) => ['view', 'sort'].includes(k) || isDefault(s[k], defaults[k]))) return 'Nothing on this list yet.';
  return `No ${many} match.${s.mine ? ' Streaming is checked only for the watch list.' : ''}`;
}

// A random visible item, not the last pick when there's another to choose.
export function choosePick(visible, last, random) {
  const pool = visible.length > 1 ? visible.filter((item) => item !== last) : visible;
  return pool.length ? pool[Math.floor(random() * pool.length)] : null;
}

export function init({ document, location, history, random }) {
  const form = document.querySelector('[data-entries]');
  const list = document.querySelector('.entry-list');
  if (!form || !list) return;
  const page = form.dataset.entries;
  const { one, many, defaults } = PAGES[page];
  const items = [...list.children];
  for (const li of items) li.dataset.text = fold([li.dataset.year, ...[...li.querySelectorAll('.entry-title, .entry-by, .entry-fact, .entry-said, .entry-note')].map((e) => e.textContent)].join(' '));
  const count = document.querySelector('.entry-count');
  const none = document.querySelector('.entry-none');
  const output = form.querySelector('output');
  let applied = defaults.sort; // the order the build wrote; a page with no Sort menu keeps it
  let last = null;
  let picked = null;

  const f = form.elements;
  const keys = Object.keys(defaults);
  const stacks = (key) => Array.isArray(defaults[key]);
  const isBox = (key) => typeof defaults[key] === 'boolean';
  const state = () => Object.fromEntries(keys.map((k) => [k, stacks(k) ? pickedIn(form, k) : isBox(k) ? f[k].checked : f[k].value]));

  // The filters live in the address (?view=favorite&sort=rank), so Back from a film's note, or a
  // bookmark, comes back to the same view. Every control is set from it, defaults included, so a
  // browser-restored value can't disagree with the list.
  const options = Object.fromEntries(keys.filter((k) => stacks(k) || f[k].options).map((k) => [k, stacks(k) ? offered(form, k) : [...f[k].options].map((o) => o.value)]));
  const start = stateFromSearch(location.search, options, defaults);
  for (const k of keys) {
    if (stacks(k)) setPicked(form, k, start[k]);
    else f[k][isBox(k) ? 'checked' : 'value'] = start[k];
  }
  if (moreIsSet(start, defaults)) form.querySelector('details')?.setAttribute('open', '');

  function remember(s) {
    const search = searchFor(s, defaults);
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
    for (const li of items) li.hidden = !matches(li.dataset, s);
    const showing = items.filter((li) => !li.hidden);
    const shown = showing.length;
    limitTo(form, 'genre', tagsOf(showing.map((li) => genresIn(li.dataset))));
    if (s.sort !== applied) {
      const order = compare(s.sort);
      for (const li of [...items].sort((a, b) => order(a.dataset, b.dataset))) list.append(li);
      applied = s.sort;
    }
    count.textContent = `${shown} ${shown === 1 ? one : many}`;
    none.hidden = shown > 0;
    none.textContent = emptyText(page, s);
    remember(s);
  }

  function pick() {
    const choice = choosePick(items.filter((li) => !li.hidden), last, random);
    clearPick();
    if (!choice) return;
    last = picked = choice;
    choice.classList.add('picked');
    const title = choice.querySelector('.entry-title');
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
  form.querySelector('[data-pick]')?.addEventListener('click', pick);
  document.defaultView?.addEventListener('pagehide', () => remember(state()));
  render();
}
