// Tests for the site build and the Worker's Access check. Run with: node --test site/test.mjs
// Each build test makes a small notebook in a temp folder, stages it with Git, and builds it
// with --root and --out, so the real notebook is never touched. Builds run one at a time, and two
// test runs shouldn't run at once, since builds outside site/ share Astro's site/.astro/ folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { scoreNote } from '../scripts/lib/score.mjs';
import worker, { validAccessToken } from './worker.js';
import { init as initRecipes } from './src/lib/recipe-filters.mjs';
import { labelsOf, labelGroups, labelName } from './src/lib/recipe-labels.mjs';

const BUILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build.mjs');

const note = (title, { tags = ['test'], body = '' } = {}) =>
  `---\ntitle: ${title}\nsummary: About ${title}.\ntags: [${tags.join(', ')}]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\n${body}\n`;
const recipe = (title, course, tags = []) =>
  `---\ntitle: ${title}\ncreated: 2026-01-01\ntags: [${[course, ...tags].join(', ')}]\ntotal_minutes: 30\nservings: 4\neffort: low\ningredients:\n  - qty: 1 cup\n    item: rice\nequipment:\n  - Pot\nsteps:\n  - |-\n    Cook **1 cup rice**.[^1]\n---\n\n[^1]: Any rice.\n`;

// Builds a site from { tracked: {path: text}, untracked: {path: text} } and returns helpers.
function site({ tracked = {}, untracked = {} }, ...flags) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'site-test-'));
  const out = path.join(root, '.out');
  const put = (files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
  };
  put(tracked);
  execFileSync('git', ['init', '-q'], { cwd: root });
  if (Object.keys(tracked).length) execFileSync('git', ['add', ...Object.keys(tracked)], { cwd: root });
  put(untracked);
  const s = {
    root,
    out,
    page: (url) => fs.readFileSync(path.join(out, url, 'index.html'), 'utf8'),
    has: (rel) => fs.existsSync(path.join(out, rel)),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
    // Builds again into the same output, after changing files: { path: text } stages a file, { path: null } removes it.
    rebuild(changes = {}) {
      for (const [file, text] of Object.entries(changes)) {
        if (text === null) execFileSync('git', ['rm', '-qf', file], { cwd: root });
        else {
          put({ [file]: text });
          execFileSync('git', ['add', file], { cwd: root });
        }
      }
      run();
      return s;
    },
  };
  const run = () => {
    s.code = 0;
    try {
      s.output = execFileSync('node', [BUILD, `--root=${root}`, `--out=${out}`, ...flags], { encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
      s.output = `${err.stdout}${err.stderr}`;
      s.code = err.status;
    }
  };
  run();
  return s;
}

// Every internal href, src, and CSS url() in a built site, with the files that use it.
function internalLinks(out) {
  const found = new Map();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) walk(file);
      else if (/\.(html|css)$/.test(e.name)) {
        const text = fs.readFileSync(file, 'utf8');
        const refs = [...text.matchAll(/(?:href|src)="([^"]+)"|url\(["']?([^"')]+)["']?\)/g)].map((m) => m[1] ?? m[2]);
        for (const ref of refs) {
          if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) continue;
          const target = decodeURI(ref.replace(/[?#].*$/, ''));
          (found.get(target) ?? found.set(target, new Set()).get(target)).add(path.relative(out, file));
        }
      }
    }
  };
  walk(out);
  return found;
}

// A movie list note: its marker becomes the list from data/films.yaml (scripts/lib/films.mjs).
const FILMS = "- title: Crazy Heart\n  year: 2009\n  watch:\n    why: See [Rio Bravo](rio-bravo.md).\n- title: Rio Bravo\n  note: rio-bravo\n  party:\n    text: ''\n";
const LIST = note('Film Lists', { body: '## Movies\n\n<!-- films: watch-never-seen (generated) -->\n\n## Party\n\n<!-- films: party (generated) -->' });

test('movie list notes render their lists from data/films.yaml, only when Git tracks it', () => {
  const s = site({ tracked: { 'data/films.yaml': FILMS, 'film-lists.md': LIST, 'rio-bravo.md': note('Rio Bravo') } });
  assert.equal(s.code, 0, s.output);
  const page = s.page('film-lists');
  assert.match(page, /<li><em>Crazy Heart<\/em> \(2009\): See <a href="\/rio-bravo\/">Rio Bravo<\/a>\.<\/li>/);
  assert.match(page, /<li><a href="\/rio-bravo\/">Rio Bravo<\/a><\/li>/);
  assert.doesNotMatch(page, /films:/);
  assert.match(s.page('rio-bravo'), /href="\/film-lists\/"/, 'backlink from a link in the data');
  assert.match(fs.readFileSync(path.join(s.out, 'search-notes.json'), 'utf8'), /Crazy Heart/);
  s.rebuild({ 'data/films.yaml': '- title: Duel\n  seen:\n    verdict: maybe\n' });
  assert.notEqual(s.code, 0);
  assert.match(s.output, /data\/films\.yaml: entry 1 \(Duel\): seen\.verdict should be/);
  s.cleanup();
  // Lists that would build empty fail instead, and a film note's retitle (checked by notes check) doesn't stop the build.
  const u = site({ tracked: { 'film-lists.md': LIST, 'rio-bravo.md': note('Rio Bravo') }, untracked: { 'data/films.yaml': FILMS } });
  assert.notEqual(u.code, 0);
  assert.match(u.output, /data\/films\.yaml isn't tracked/);
  u.rebuild({ 'data/films.yaml': `${FILMS}- title: Rio Bravo\n  party:\n    text: ''\n`, 'rio-bravo.md': note('Río Bravo') });
  assert.equal(u.code, 0, u.output);
  u.cleanup();
});

// The reading list: its markers become lists from data/books.yaml (scripts/lib/books.mjs).
const BOOKS = "- title: Rio Bravo\n  author: B.H. McCampbell\n  kind: story\n  want:\n    why: See [Rio Bravo](rio-bravo.md).\n- title: Dune\n  read:\n    date: 2026-12-01\n";
const READING = note('Reading List', { body: '## To read\n\n<!-- books: to-read (generated) -->\n\n## To reread\n\n<!-- books: to-reread -->\n\n## Read\n\n<!-- books: read -->' });

const WHOLE_READING = note('Reading List', { body: 'My books.\n\n<!-- books: all (generated) -->' });

test('Reading List shows its whole list as rows with filters, starting on To read', () => {
  const solo = "- title: Solo\n  editions:\n    audio: Read by [Someone](https://x.com/).\n  want:\n    why: ''\n";
  const s = site({ tracked: { 'data/books.yaml': BOOKS + solo, 'reading-list.md': WHOLE_READING, 'rio-bravo.md': note('Rio Bravo') } });
  assert.equal(s.code, 0, s.output);
  const page = s.page('reading-list');
  assert.match(page, /<p>My books\.<\/p>[\s\S]*<form class="entry-filters" data-entries="books"/, 'the note\'s own text, then the filters');
  assert.match(page, /<option value="to-read" selected>To read<\/option>/);
  assert.match(page, /<li data-i="0"[^>]*><strong class="entry-title">Rio Bravo<\/strong>, <span class="entry-by">B\.H\. McCampbell<\/span>/);
  assert.match(page, /See <a href="\/rio-bravo\/">Rio Bravo<\/a>\./);
  assert.match(page, /<li hidden[^>]*data-views="all read"[\s\S]*Dune/, 'a read book starts hidden');
  assert.match(page, /<p class="entry-note">Audio: Read by <a href="https:\/\/x\.com\/"[^>]*>Someone<\/a>\.<\/p>/, 'one pick alone still says which it is');
  assert.match(page, /2 books</);
  assert.doesNotMatch(page, /name="(sort|decade|mine)"|data-pick|books:|class="toc"/);
  assert.match(page, /<script type="module" src="\/_astro\/Entries/);
  assert.match(s.page('rio-bravo'), /href="\/reading-list\/"/, 'backlink from a link in the data');
  const entry = JSON.parse(fs.readFileSync(path.join(s.out, 'search-notes.json'), 'utf8')).find((e) => e.id === 'reading-list');
  assert.equal(entry.filters, true);
  assert.match(entry.body, /## To read\n\n- "Rio Bravo,"[\s\S]*## To reread\n\nNone yet\.[\s\S]*## Read\n\n- \*Dune\*/, 'search reads the whole list');
  s.cleanup();
});

test('separate reading list markers render as plain lists, only when Git tracks the data', () => {
  const s = site({ tracked: { 'data/books.yaml': BOOKS, 'reading-list.md': READING, 'rio-bravo.md': note('Rio Bravo') } });
  assert.equal(s.code, 0, s.output);
  const page = s.page('reading-list');
  assert.match(page, /<li>&quot;Rio Bravo,&quot; B\.H\. McCampbell: See <a href="\/rio-bravo\/">Rio Bravo<\/a>\.<\/li>/);
  assert.match(page, /<p>None yet\.<\/p>/);
  assert.match(page, /<li><em>Dune<\/em> \(read 2026-12-01\)<\/li>/);
  assert.doesNotMatch(page, /books:/);
  assert.match(s.page('rio-bravo'), /href="\/reading-list\/"/, 'backlink from a link in the data');
  s.rebuild({ 'data/books.yaml': '- title: Dune\n  kind: poem\n  read: {}\n' });
  assert.notEqual(s.code, 0);
  assert.match(s.output, /data\/books\.yaml: entry 1 \(Dune\): kind "poem"/);
  s.cleanup();
  const u = site({ tracked: { 'reading-list.md': WHOLE_READING }, untracked: { 'data/books.yaml': BOOKS } });
  assert.notEqual(u.code, 0);
  assert.match(u.output, /data\/books\.yaml isn't tracked/);
  u.cleanup();
});

// The Watchlist page: rows built from the data, and the pure parts of its browser code.
const { movieRows } = await import('./src/lib/movie-rows.mjs');
const { bookRows } = await import('./src/lib/book-rows.mjs');
const { PAGES, matches, compare, choosePick, emptyText, fold, init, resultUrl, stateFromSearch, searchFor, moreIsSet } = await import('./src/lib/entries.mjs');
const DEFAULTS = PAGES.films.defaults;
const MOVIE_DATA = [
  { title: 'Crazy Heart', year: '2009', watch: { why: 'See *Badlands* and [Rio Bravo](rio-bravo.md).' }, streaming: { checked: '2026-12-03', where: 'mine', detail: 'Netflix', fix: 'checked by hand' } },
  { title: 'Rio Bravo', year: '1959', note: 'rio-bravo', genres: 'Westerns; Stand-up, specials, and TV', seen: { verdict: 'again', comment: 'Hawks.' }, favorite: { rank: '10', text: 'the best' }, party: { text: '' } },
  { title: 'The Thing', year: '1982', favorite: { rank: '2' }, watch: { why: 'Again.', rewatch: 'yes' } },
  { title: 'Jaws', kate: { group: 'share', text: 'summer' } },
  { title: 'Amélie', year: '2001', seen: { verdict: 'not' }, streaming: { checked: '2026-12-03', where: 'mine' } },
];
const rows = () => movieRows(MOVIE_DATA, { noteUrl: (id) => (id === 'rio-bravo' ? '/rio-bravo/' : null), render: (md) => `<i>${md}</i>` });

test('movie rows carry the strings the page filters by, and facts paired with what was said', () => {
  const [crazy, rio, thing, jaws, amelie] = rows();
  assert.equal(crazy.views, 'all want');
  assert.equal(rio.views, 'all watched again favorite party');
  assert.equal(thing.views, 'all rewatch watched favorite');
  assert.equal(jaws.views, 'all watched kate');
  assert.deepEqual([crazy.decade, jaws.decade, crazy.mine, amelie.mine, crazy.kind], ['2000', '', 'yes', '', 'movie'], 'streaming counts only for the watch list');
  assert.equal(rio.url, '/rio-bravo/');
  assert.equal(crazy.url, '');
  assert.equal(thing.sort, 'thing');
  assert.deepEqual(rio.facts.map((f) => f.label), ['Seen: watch again', 'Westerns', 'Stand-up, specials, and TV', 'Favorite #2', 'Watch party']);
  assert.equal(rio.facts[3].said, '<i>the best</i>');
  assert.equal(rio.facts[4].said, '', 'empty party text says nothing');
  assert.equal(thing.facts.find((f) => f.label.startsWith('Favorite')).label, 'Favorite #1', 'numbered by position in rank order');
  assert.deepEqual(crazy.facts.at(-1), { label: 'On my TV: Netflix', checked: '(checked 2026-12-03; corrected by hand: checked by hand)' });
  assert.deepEqual(crazy.notes, [{ label: 'Watch list', html: '<i>See *Badlands* and [Rio Bravo](rio-bravo.md).</i>' }]);
  assert.equal(jaws.facts[0].label, 'With Kate: to share');
});

test('movie filters match on views, genre, decade, kind, my TV, and folded words', () => {
  const d = (row) => ({ ...row, text: fold(`${row.title} ${row.notes.map((n) => n.html).join(' ')}`) });
  const [crazy, rio, thing, jaws, amelie] = rows().map(d);
  assert.deepEqual([crazy, rio, thing, jaws, amelie].map((r) => matches(r, DEFAULTS)), [true, false, false, false, false], 'default is want to watch');
  const all = { ...DEFAULTS, view: 'all' };
  assert.ok(matches(rio, { ...all, genre: ['Westerns'], decade: '1950' }));
  assert.ok(matches(rio, { ...all, genre: ['Stand-up, specials, and TV'] }), 'a second genre counts, commas and all');
  assert.ok(!matches(crazy, { ...all, genre: ['Westerns'] }), 'a film with no genres');
  const second = 'Stand-up, specials, and TV';
  assert.ok(matches(rio, { ...all, genre: ['Westerns', second] }), 'both genres');
  assert.ok(matches(rio, { ...all, genre: [second, 'Westerns'] }), 'in either order');
  assert.ok(!matches(rio, { ...all, genre: ['Westerns', 'Drama'] }), 'one of two is not enough');
  const three = { ...rio, genres: 'Westerns; Comedy; Drama; War' };
  assert.ok(matches(three, { ...all, genre: ['War', 'Westerns', 'Comedy', 'Drama'] }), 'as many as it has');
  assert.ok(!matches(three, { ...all, genre: ['War', 'Westerns', 'Comedy', 'Crime'] }), 'three of four is not enough');
  assert.ok(matches(crazy, { ...all, mine: true }));
  assert.ok(!matches(rio, { ...all, mine: true }));
  assert.ok(!matches(rio, { ...all, kind: 'tv' }));
  assert.ok(matches(amelie, { ...all, q: 'AMELIE' }), 'accents fold');
  assert.ok(matches(crazy, { ...all, q: 'badlands heart' }), 'every word, in any order');
  assert.ok(!matches(crazy, { ...all, q: 'badlands jaws' }));
  assert.ok(matches(crazy, { ...all, q: '2009' }));
  assert.ok(matches(crazy, { ...all, q: 'crazy heart (2009)' }), 'as titles are written');
  assert.ok(!matches(crazy, { ...all, q: 'crazy heart (2010)' }));
  assert.ok(matches({ ...crazy, sort: 'blade runner 2049' }, { ...all, q: '2049' }), 'a number in the title');
  assert.ok(!matches({ ...crazy, text: `${crazy.text} added 1959-01-01` }, { ...all, q: '1959' }), 'a year matches only the film\'s year');
  assert.equal(fold('Charlotte’s Web'), "charlotte's web");
});

test('movie sorts are total orders: yearless and unranked last, The ignored, ties by file order', () => {
  const list = rows();
  const order = (sort) => [...list].sort(compare(sort)).map((r) => r.title);
  assert.deepEqual(order('title'), ['Amélie', 'Crazy Heart', 'Jaws', 'Rio Bravo', 'The Thing']);
  assert.deepEqual(order('new'), ['Crazy Heart', 'Amélie', 'The Thing', 'Rio Bravo', 'Jaws']);
  assert.deepEqual(order('old'), ['Rio Bravo', 'The Thing', 'Amélie', 'Crazy Heart', 'Jaws']);
  assert.deepEqual(order('rank'), ['The Thing', 'Rio Bravo', 'Amélie', 'Crazy Heart', 'Jaws'], 'rank 2 before 10, numerically');
  const twins = [{ sort: 'x', year: '', rank: '', i: '1' }, { sort: 'x', year: '', rank: '', i: '0' }];
  assert.deepEqual(twins.sort(compare('title')).map((r) => r.i), ['0', '1']);
});

test('movie filters round-trip through the address, ignoring what the form does not offer', () => {
  const options = { view: ['want', 'favorite', 'all'], genre: ['Westerns', 'Comedy', 'Stand-up, specials, and TV'], decade: ['', '1970'], kind: ['', 'tv'], sort: ['title', 'rank'] };
  assert.deepEqual(stateFromSearch('?view=favorite&sort=rank', options, DEFAULTS), { ...DEFAULTS, view: 'favorite', sort: 'rank' });
  assert.deepEqual(stateFromSearch('?view=bogus&genre=Nope&decade=1970s&utm=1', options, DEFAULTS), DEFAULTS);
  assert.deepEqual(stateFromSearch('?constructor=x&toString=y&__proto__=z', options, DEFAULTS), DEFAULTS);
  assert.equal(stateFromSearch('?view=favorite&view=bogus', options, DEFAULTS).view, 'favorite');
  assert.equal(stateFromSearch('?view=bogus&view=all', options, DEFAULTS).view, 'all');
  assert.equal(stateFromSearch('?q=L%C3%A9on+x', options, DEFAULTS).q, 'Léon x');
  assert.equal(stateFromSearch('?mine=1', options, DEFAULTS).mine, true);
  assert.equal(stateFromSearch('?mine=true', options, DEFAULTS).mine, false);
  assert.equal(searchFor(DEFAULTS, DEFAULTS), '');
  assert.equal(searchFor({ ...DEFAULTS, view: 'all', q: 'two words', mine: true }, DEFAULTS), '?q=two+words&view=all&mine=1');
  assert.equal(moreIsSet(stateFromSearch('?sort=title&genre=Nope&mine=0', options, DEFAULTS), DEFAULTS), false, 'nothing really set');
  assert.equal(moreIsSet(stateFromSearch('?sort=rank', options, DEFAULTS), DEFAULTS), true);
  assert.deepEqual(stateFromSearch('?view=favorite&genre=Westerns&sort=rank', options, DEFAULTS), { ...DEFAULTS, view: 'favorite', genre: ['Westerns'], sort: 'rank' }, 'an address saved when there was one Genre menu');
  assert.deepEqual(stateFromSearch('?genre=Comedy&genre=Nope&genre=Westerns&genre=Comedy', options, DEFAULTS).genre, ['Comedy', 'Westerns'], 'each one offered, once');
  assert.deepEqual(DEFAULTS.genre, [], 'the defaults are never added to');
  const books = PAGES.books.defaults;
  assert.deepEqual(stateFromSearch('?view=read&sort=rank&mine=1&genre=Comedy', { view: ['to-read', 'read'], genre: ['Comedy'] }, books), { ...books, view: 'read', genre: ['Comedy'] }, 'books ignore what only films have');
  assert.equal(searchFor({ ...books, view: 'read' }, books), '?view=read');
  assert.equal(moreIsSet({ ...books, view: 'read', q: 'x' }, books), false);
  assert.equal(moreIsSet({ ...books, genre: ['Comedy'] }, books), true);
  const s = { ...DEFAULTS, view: 'favorite', decade: '1970', genre: ['Comedy', 'Stand-up, specials, and TV'], q: 'é' };
  assert.equal(searchFor(s, DEFAULTS), '?q=%C3%A9&view=favorite&decade=1970&genre=Comedy&genre=Stand-up%2C+specials%2C+and+TV');
  assert.deepEqual(stateFromSearch(searchFor(s, DEFAULTS), options, DEFAULTS), s);
});

test('pick one chooses a visible film, not the last pick when there is another', () => {
  assert.equal(choosePick([], null, () => 0), null);
  assert.equal(choosePick(['a'], 'a', () => 0.9), 'a');
  assert.equal(choosePick(['a', 'b'], 'a', () => 0), 'b');
  assert.equal(choosePick(['a', 'b', 'c'], null, () => 0.99), 'c');
});

test('a search result opens its page on what was found', () => {
  const e = { url: '/watchlist/', title: 'Watchlist', aliases: ['Watch List', 'Movies to Watch'], tags: ['movies'], summary: 'Shows I want to watch.', body: "## Where it streams\n\n- Charlotte's Web (1973): Kanopy (corrected by hand: not on Hulu (US))\n- Thieves Like Us (1974): nothing listed in the US\n\n## Movies\n\n- *Amélie* (2001): See [Paris](heavens-gate.md).\n- *Jaws* (1975)" };
  assert.equal(resultUrl(e, 'Watch list'), '/watchlist/', 'the page itself');
  assert.equal(resultUrl(e, "Charlotte’s web"), '/watchlist/?q=charlotte%27s+web&view=all');
  assert.equal(resultUrl(e, 'watch list amélie'), '/watchlist/?q=amelie&view=all', 'without the words that name the page');
  assert.equal(resultUrl(e, 'jaws|duel'), '/watchlist/?view=all');
  assert.equal(resultUrl(e, 'films|movies'), '/watchlist/');
  assert.equal(resultUrl(e, "Charlotte's Web (1973)"), '/watchlist/?q=charlotte%27s+web+%281973%29&view=all');
  for (const q of ['streams', 'heavens', 'jaws amélie', 'the thieves', 'charlotte hulu']) assert.equal(resultUrl(e, q), '/watchlist/', `${q} is on no one line of the list`);
});

test('an empty list says so, and filters that miss say something else', () => {
  const books = PAGES.books.defaults;
  assert.equal(emptyText('books', { ...books, view: 'read' }), 'Nothing on this list yet.');
  assert.equal(emptyText('books', { ...books, genre: ['Comedy'] }), 'No books match.');
  assert.equal(emptyText('films', { ...DEFAULTS, view: 'party', sort: 'new' }), 'Nothing on this list yet.', 'sorting is not filtering');
  assert.equal(emptyText('films', { ...DEFAULTS, mine: true }), 'No titles match. Streaming is checked only for the watch list.');
});

const BOOK_DATA = [
  { title: 'Dune', author: 'Frank Herbert', genres: 'Sci-fi; Adventure and fantasy', want: { why: 'See [Rio Bravo](rio-bravo.md).' } },
  { title: 'Old', read: { date: '2025-01-01' } },
  { title: 'The Bet', author: 'Anton Chekhov', kind: 'story', genres: 'Drama', want: { why: '', reread: 'yes' }, read: { date: '2024-01-01', comment: 'Good.' } },
  { title: 'New', read: { date: '2026-12-01' } },
  { title: '1984', kind: 'series', want: { why: '' } },
];

test('book rows run in the note\'s order, one per book, with the strings the page filters by', () => {
  const rows = bookRows(BOOK_DATA, { render: (md) => `<i>${md}</i>` });
  assert.deepEqual(rows.map((r) => r.title), ['Dune', '1984', 'The Bet', 'New', 'Old'], 'to read, to reread, then read newest first');
  assert.deepEqual(rows.map((r) => r.views), ['all to-read', 'all to-read', 'all to-reread read', 'all read', 'all read']);
  assert.deepEqual(rows.map((r) => r.kind), ['book', 'series', 'story', 'book', 'book']);
  assert.deepEqual(rows[2].facts, [{ label: 'To reread' }, { label: 'Read', checked: '2024-01-01' }, { label: 'Short story' }, { label: 'Drama' }]);
  assert.deepEqual(rows[2].notes, [{ label: 'Read', html: '<i>Good.</i>' }], 'an empty reason says nothing');
  assert.equal(rows[0].by, 'Frank Herbert');
  const all = { ...PAGES.books.defaults, view: 'all' };
  assert.ok(matches({ ...rows[0], text: '' }, { ...all, genre: ['Adventure and fantasy', 'Sci-fi'] }));
  assert.ok(matches({ ...rows[1], text: '' }, { ...all, q: '1984' }), 'a year that is the title');
});

test('a book to read shows its print and audio picks on their own lines, always labeled', () => {
  const editions = { print: 'P.', audio: 'A.' };
  const rows = bookRows([{ title: 'X', editions, want: { why: '' } }, { title: 'Y', editions, read: {} }], { render: String });
  assert.deepEqual(rows[0].notes, [{ label: 'Print', html: 'P.', labeled: true }, { label: 'Audio', html: 'A.', labeled: true }]);
  assert.deepEqual(rows[1].notes, []);
  const all = { ...PAGES.books.defaults, view: 'all' };
  assert.ok(matches({ ...rows[0], text: 'print: the 1981 one' }, { ...all, q: '1981' }), 'a book has no year of its own, so a year finds the words about it');
  assert.ok(!matches({ ...rows[0], text: 'print: the 1981 one' }, { ...all, q: '1982' }));
  assert.ok(!matches({ ...rows[0], year: '', text: 'added 1981-01-01' }, { ...all, q: '1981' }), 'a film with no year still ignores dates');
});

// Runs init against a stand-in page: only what init touches.
function entriesPage(page, rows, { genre = [], ...controls }, search = '') {
  const listeners = {};
  const items = rows.map((r) => ({ dataset: { ...r }, hidden: false, querySelectorAll: () => [{ textContent: r.title }, { textContent: r.by ?? '' }] }));
  const list = { children: items, append: (li) => items.push(...items.splice(items.indexOf(li), 1)) };
  const details = { open: false, setAttribute: () => (details.open = true) };
  // Checked and usable the wrong way round, as a browser may restore them.
  const boxes = genre.map((value) => ({ value, checked: true, disabled: true }));
  const form = {
    dataset: { entries: page },
    elements: Object.fromEntries(Object.entries(controls).map(([k, options]) => [k, options ? { value: options[0], options: options.map((value) => ({ value })) } : { value: '', checked: false }])),
    querySelector: (q) => (q === 'details' ? details : null),
    querySelectorAll: (q) => (q === 'input[name="genre"]' ? boxes : []),
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  const count = {};
  const none = {};
  const location = { search, pathname: '/x/', hash: '' };
  const history = { state: null, replaceState: (_, __, url) => (location.search = url.slice('/x/'.length)) };
  const document = { querySelector: (q) => ({ '[data-entries]': form, '.entry-list': list, '.entry-count': count, '.entry-none': none })[q] };
  init({ document, location, history, random: () => 0 });
  return { form, count, none, details, location, shown: () => items.filter((li) => !li.hidden).map((li) => li.dataset.title), change: (k, v) => ((form.elements[k].value = v), listeners.input()), tap: (g) => ((box) => ((box.checked = !box.checked), listeners.input()))(boxes.find((b) => b.value === g)), usable: () => boxes.filter((b) => !b.disabled).map((b) => b.value) };
}

test('the filters on Reading List keep the list\'s order, search authors, and live in the address', () => {
  const controls = { q: null, view: ['to-read', 'to-reread', 'read', 'all'], genre: ['Sci-fi', 'Adventure and fantasy', 'Drama'], kind: ['', 'book', 'story', 'series'] };
  const rows = bookRows(BOOK_DATA, { render: String });
  const p = entriesPage('books', rows, controls);
  assert.deepEqual(p.shown(), ['Dune', '1984'], 'starts on To read, not A to Z');
  assert.equal(p.count.textContent, '2 books');
  p.change('view', 'all');
  assert.deepEqual(p.shown(), ['Dune', '1984', 'The Bet', 'New', 'Old']);
  p.change('q', 'chekhov');
  assert.deepEqual(p.shown(), ['The Bet']);
  assert.equal(p.count.textContent, '1 book');
  assert.equal(p.location.search, '?q=chekhov&view=all');
  p.tap('Drama');
  p.change('view', 'to-read');
  assert.equal(p.none.hidden, false);
  assert.equal(p.none.textContent, 'No books match.');
  const back = entriesPage('books', rows, controls, '?view=all&genre=Sci-fi&genre=Adventure+and+fantasy');
  assert.deepEqual(back.shown(), ['Dune']);
  assert.equal(back.details.open, true, 'More filters opens when one of them is set');
});

test('genres stack, and only one that leaves something can be added', () => {
  const book = (title, genres, more = { want: { why: '' } }) => ({ title, genres, ...more });
  const rows = bookRows([book('A', 'Sci-fi; Comedy; War'), book('B', 'Sci-fi; Comedy'), book('C', 'Sci-fi; Drama'), book('D', 'Food'), book('E', 'Crime', { read: {} })], { render: String });
  const controls = { q: null, view: ['to-read', 'read', 'all'], kind: [''], genre: ['Sci-fi', 'Comedy', 'War', 'Drama', 'Food', 'Crime'] };
  const p = entriesPage('books', rows, controls);
  assert.deepEqual(p.shown(), ['A', 'B', 'C', 'D'], 'boxes the browser left checked are cleared');
  assert.deepEqual(p.usable(), ['Sci-fi', 'Comedy', 'War', 'Drama', 'Food'], 'nothing to read is Crime');
  p.tap('Sci-fi');
  assert.deepEqual(p.usable(), ['Sci-fi', 'Comedy', 'War', 'Drama']);
  p.tap('Comedy');
  p.tap('War');
  assert.deepEqual(p.shown(), ['A']);
  assert.equal(p.location.search, '?genre=Sci-fi&genre=Comedy&genre=War');
  assert.deepEqual(p.usable(), ['Sci-fi', 'Comedy', 'War']);
  p.change('view', 'read');
  assert.deepEqual(p.shown(), []);
  assert.deepEqual(p.usable(), ['Sci-fi', 'Comedy', 'War'], 'picked ones can always be taken off');
  for (const g of ['Sci-fi', 'Comedy', 'War']) p.tap(g);
  assert.deepEqual(p.usable(), ['Crime']);
  assert.equal(p.location.search, '?view=read');
  assert.deepEqual(entriesPage('books', rows, { ...controls, genre: [] }, '?genre=Sci-fi').shown(), ['A', 'B', 'C', 'D'], 'a page with no genres');
});

const MOVIE_FILMS = `- title: Crazy Heart
  year: 2009
  watch:
    why: "See *Badlands*, [Rio Bravo](rio-bravo.md), [a story](https://example.com/x), and x[^1] <b>."
- title: The Zany & Furious
  year: 2009
  watch:
    why: Cars.
  streaming:
    checked: 2026-12-03
    where: mine
    detail: Max
  genres: Comedy
- title: Rio Bravo
  year: 1959
  genres: Westerns; Comedy
  note: rio-bravo
  favorite:
    rank: 1
    text: "[*the best*](jaws.md)"
- title: Shane
  note: shane
  watch:
    why: Again.
    rewatch: yes
`;

test('the Watchlist page lists every film, renders the default view, and needs tracked data', () => {
  const s = site({ tracked: { 'data/films.yaml': MOVIE_FILMS, 'rio-bravo.md': note('Rio Bravo'), 'shane.md': note('Shane'), 'jaws.md': note('Jaws') } });
  assert.equal(s.code, 0, s.output);
  const page = s.page('watchlist');
  assert.equal([...page.matchAll(/<li [^>]*data-views=/g)].length, 4);
  assert.match(page, /<a class="entry-title" href="\/rio-bravo\/">Rio Bravo<\/a>/);
  assert.match(page, /<li hidden[^>]*data-views="all watched favorite"/, 'seen films start hidden');
  assert.deepEqual([...page.matchAll(/data-i="(\d+)"/g)].map((m) => m[1]), ['0', '2', '3', '1'], 'A to Z, The ignored');
  assert.match(page, /<li data-i="0" data-views="all want"/);
  assert.match(page, /2 titles/);
  assert.match(page, /The Zany &amp; Furious/);
  assert.match(page, /See <em>Badlands<\/em>, <a href="\/rio-bravo\/">Rio Bravo<\/a>, <a href="https:\/\/example\.com\/x" rel="noreferrer">a story<\/a>, and x\[\^1\] &lt;b&gt;\./);
  assert.match(page, /<span class="entry-fact">Favorite #1<\/span> \(<span class="entry-said"><a href="\/jaws\/"><em>the best<\/em><\/a><\/span>\)/);
  assert.match(page, /data-genres="Westerns; Comedy"/);
  assert.match(page, /<\/legend><label><input type="checkbox" name="genre" value="Westerns" disabled> Westerns<\/label><label><input type="checkbox" name="genre" value="Comedy"> Comedy<\/label><\/fieldset>/, 'one box per genre in use, in the list\'s order, off when nothing in the first view has it');
  assert.match(page, /<button type="button" data-pick>/);
  assert.match(page, /<span class="entry-fact">Want to watch<\/span> · <span class="entry-fact">Comedy<\/span> · <span class="entry-fact">On my TV: Max<\/span> <span class="entry-checked">\(checked 2026-12-03\)<\/span>/, 'the check date is kept out of the searched facts');
  assert.match(page, /src="\/_astro\/[^"]*\.js"/);
  assert.match(page, /<a href="\/watchlist\/" aria-current="page">Watchlist<\/a>/);
  assert.match(s.page('rio-bravo'), /<a href="\/watchlist\/">Watchlist<\/a>/, 'nav link on every page');
  assert.match(s.page('rio-bravo'), /<h2>Backlinks<\/h2><ul><li><a href="\/watchlist\/">Watchlist<\/a><\/li><\/ul>/, 'a link in a reason on the watch list, once');
  assert.match(s.page('shane'), /<h2>Backlinks<\/h2><ul><li><a href="\/watchlist\/">/, 'so does being on it with a note');
  assert.doesNotMatch(s.page('jaws'), /class="backlinks"/, 'other film text adds none');
  const search = JSON.parse(fs.readFileSync(path.join(s.out, 'search-notes.json'), 'utf8'));
  const top = (q) => search.map((e) => ({ e, m: scoreNote({ ...e, data: e }, q) })).filter(({ m }) => m).sort((x, y) => y.m.score - x.m.score)[0]?.e;
  for (const q of ['watch list', 'Watchlist', 'movies to watch', 'films to watch', 'shows to watch', 'movies', 'crazy heart', 'furious cars']) assert.equal(top(q)?.url, '/watchlist/', q);
  assert.equal(top('watch list').kind, 'page');
  assert.equal(top('watch list').filters, true);
  assert.match(top('watch list').body, /\*\*On my TV:\*\*[\s\S]*### Want to rewatch\n\n- \[Shane\]\(shane\.md\)/, 'the whole watch list, as search read it in the note');
  s.rebuild({ 'data/films.yaml': '' });
  assert.equal(s.code, 0, s.output);
  assert.match(s.page('watchlist'), /No movies or shows yet\./);
  assert.match(s.page('watchlist'), /<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(s.page('rio-bravo'), /href="\/watchlist\/"/, 'no data, no nav link');
  // Neither a genre the list doesn't have nor an entry from before genres stops a deploy.
  s.rebuild({ 'data/films.yaml': '- title: Duel\n  genres: Trucks\n  seen:\n    verdict: again\n- title: Shane\n  seen:\n    verdict: again\n    genre: Westerns\n', 'seen.md': note('Seen', { body: '<!-- films: seen-again -->' }) });
  assert.equal(s.code, 0, s.output);
  assert.match(s.page('watchlist'), /value="Westerns"[^>]*> Westerns<\/label><label><input[^>]*value="Trucks"/);
  assert.match(s.page('seen'), /<h3 id="westerns">[\s\S]*Shane[\s\S]*<h3 id="trucks">[\s\S]*Duel/);
  s.rebuild({ 'data/films.yaml': 'title: Duel\n' });
  assert.notEqual(s.code, 0, 'a mapping instead of a list fails the build');
  s.cleanup();
  const u = site({ tracked: { 'rio-bravo.md': note('Rio Bravo') }, untracked: { 'data/films.yaml': MOVIE_FILMS } });
  assert.equal(u.code, 0, u.output);
  assert.match(u.page('watchlist'), /No movies or shows yet\./, 'untracked data is never published');
  assert.doesNotMatch(fs.readFileSync(path.join(u.out, 'search-notes.json'), 'utf8'), /watchlist/, 'and search has nothing to lead to');
  u.cleanup();
  const m = site({ tracked: { 'movies.md': note('Movies'), 'watchlist.md': note('Watchlist'), 'watch-list.md': note('Watch List') } });
  assert.notEqual(m.code, 0);
  assert.match(m.output, /collide with the site's own pages; rename them: movies\.md, watch-list\.md, watchlist\.md/, 'old addresses too, since the Worker redirects them');
  m.cleanup();
});

// Runs the Recipes page's init against a stand-in page: only what it touches.
function recipesPage(rows, tags, search = '') {
  let onInput;
  let onLeave;
  const items = rows.map((r) => ({ dataset: { minutes: '', effort: '', ...r }, hidden: false }));
  const boxes = tags.map((value) => ({ value, checked: true, disabled: true }));
  const picked = { textContent: 'any' };
  const menu = (...values) => ({ value: '', options: ['', ...values].map((value) => ({ value })) });
  const form = {
    elements: { q: { value: 'left over' }, minutes: menu('30', '60'), effort: menu('low', 'high') },
    querySelector: () => picked,
    querySelectorAll: () => boxes,
    addEventListener: (type, fn) => type === 'input' && (onInput = fn),
  };
  const groups = rows.map((_, i) => ({ hidden: false, querySelector: () => (items[i].hidden ? null : items[i]) }));
  const count = {};
  const none = {};
  const location = { search, pathname: '/recipes/', hash: '' };
  const history = { state: null, busy: false, replaceState: (_, __, url) => { if (history.busy) throw new Error('too often'); location.search = url.slice('/recipes/'.length); } };
  const document = {
    defaultView: { addEventListener: (type, fn) => type === 'pagehide' && (onLeave = fn) },
    querySelector: (q) => ({ '[data-recipes]': form, '.entry-count': count, '.entry-none': none })[q],
    querySelectorAll: (q) => (q === '[data-item]' ? items : groups),
  };
  initRecipes({ document, location, history });
  return {
    form, count, none, picked, location, history,
    leave: () => onLeave(),
    shown: () => items.filter((li) => !li.hidden).map((li) => li.dataset.title),
    sections: () => groups.filter((g) => !g.hidden).length,
    usable: () => boxes.filter((b) => !b.disabled).map((b) => b.value),
    tap: (v) => ((b) => ((b.checked = !b.checked), onInput()))(boxes.find((b) => b.value === v)),
    set: (k, v) => ((form.elements[k].value = v), onInput()),
  };
}
const DISHES = [
  { title: 'Orzo', text: 'orzo spinach cumin', tags: 'italian one-pot', minutes: '30', effort: 'low' },
  { title: 'Zuppa', text: 'zuppa sausage spinach', tags: 'italian one-pot sausage', minutes: '60', effort: 'low' },
  { title: 'Tacos', text: 'tacos tequila', tags: 'mexican', minutes: '30', effort: 'high' },
  { title: 'Later', text: 'later', tags: '' },
];
const DISH_TAGS = ['sausage', 'italian', 'mexican', 'one-pot'];

test("the Recipes page's boxes stack, turn off what would leave nothing, and stay in the address", () => {
  const p = recipesPage(DISHES, DISH_TAGS);
  assert.deepEqual(p.shown(), ['Orzo', 'Zuppa', 'Tacos', 'Later'], 'a control the browser restored is reset');
  assert.deepEqual(p.usable(), DISH_TAGS);
  assert.equal(p.picked.textContent, 'any');
  p.tap('italian');
  p.tap('one-pot');
  assert.deepEqual(p.shown(), ['Orzo', 'Zuppa']);
  assert.deepEqual(p.usable(), ['sausage', 'italian', 'one-pot']);
  assert.equal(p.location.search, '?tag=italian&tag=one-pot');
  assert.equal(p.picked.textContent, 'italian, one pot', "the fold names what's picked");
  p.tap('sausage');
  assert.deepEqual([p.shown(), p.count.textContent, p.sections()], [['Zuppa'], '1 recipe', 1]);
  p.set('minutes', '30');
  assert.deepEqual([p.shown(), p.count.textContent, p.none.hidden], [[], '0 recipes', false]);
  for (const t of ['sausage', 'italian', 'one-pot']) p.tap(t);
  assert.deepEqual(p.shown(), ['Orzo', 'Tacos'], 'a recipe with no time is never "30 min or less"');
  p.history.busy = true;
  p.set('effort', 'high');
  assert.deepEqual(p.shown(), ['Tacos'], 'even when Safari refuses to change the address');
  p.history.busy = false;
  p.leave();
  assert.equal(p.location.search, '?minutes=30&effort=high', 'leaving the page catches the address up');
});

test('a Recipes address brings its filters back, and a tag with no box is searched as words', () => {
  const p = recipesPage(DISHES, DISH_TAGS, '?tag=italian&minutes=30&q=cumin+spinach');
  assert.deepEqual([p.shown(), p.picked.textContent, p.form.elements.q.value], [['Orzo'], 'italian', 'cumin spinach']);
  const old = recipesPage(DISHES, DISH_TAGS, '?tag=tequila');
  assert.deepEqual([old.shown(), old.form.elements.q.value, old.picked.textContent], [['Tacos'], 'tequila', 'any']);
});

test("a recipe's boxes come from its lists and tags, grouped", () => {
  const labels = labelsOf(['entrees', 'italian', 'curry'], ['Penne', 'Chicken broth', 'Slow cooker']);
  assert.deepEqual(labels, ['italian', 'curry', 'pasta', 'slow-cooker'], 'broth is not chicken, and the course has no box');
  assert.deepEqual(labelGroups([labels]).map((g) => [g.legend, ...g.options]), [['Ingredients', 'pasta'], ['Equipment', 'slow-cooker'], ['Cuisine', 'italian'], ['Other', 'curry']]);
  assert.equal(labelName('one-pot'), 'One pot');
  assert.deepEqual(labelsOf(['breads'], ['Ground cinnamon', 'Chopped peanuts', 'Tortilla chips']), ['cinnamon', 'peanuts', 'tortilla-chips']);
});

test('notes and recipes get separate sections', () => {
  const s = site({
    tracked: {
      'how-to-learn.md': note('How to Learn'),
      'recipes/soups/zuppa.md': recipe('Zuppa Toscana', 'soups', ['to-try']).replace('item: rice', 'item: Italian sausages').replace('\ntotal_minutes', '\ncuisine: [italian]\nseason: [fall, winter]\ntotal_minutes'),
      'recipes/breakfast/pancakes.md': recipe('Pancakes', 'breakfast'),
      'recipes/breads/buns.md': recipe('Buns', 'breads', ['breakfast']),
      'recipes/CLAUDE.md': '# Recipes\n',
      'CLAUDE.md': '# Notebook\n',
    },
  });
  assert.equal(s.code, 0, s.output);
  const notes = s.page('notes');
  assert.match(notes, /How to Learn/);
  assert.doesNotMatch(notes, /Zuppa/);
  const recipes = s.page('recipes');
  assert.match(recipes, /Zuppa Toscana/);
  assert.match(recipes, /data-minutes="30"/);
  const boxes = [...recipes.matchAll(/<input type="checkbox" name="tag" value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(boxes, ['sausage', 'italian', 'fall', 'winter', 'breakfast', 'to-try'], 'from the lists, the fields, then other tags, and only what some recipe has');
  for (const tags of ['breakfast', 'breads breakfast']) assert.ok(recipes.includes(`data-tags="${tags}"`), 'a course that is also a tag finds both');
  assert.match(recipes, /<form[^>]* data-recipes/);
  assert.match(recipes, /<noscript><style>\.entry-filters/);
  assert.match(recipes, /src="\/_astro\/RecipesScript[^"]*\.js"/);
  for (const hook of ['data-picked', 'entry-count', 'entry-none', 'data-item', 'data-group']) assert.ok(recipes.includes(hook), hook);
  assert.match(recipes, /data-text="[^"]*italian sausages[^"]*pot/, 'words find ingredients and equipment');
  for (const l of ['italian', 'sausage']) assert.ok(s.page('recipes/soups/zuppa').includes(`href="/recipes/?tag=${l}"`), l);
  assert.doesNotMatch(recipes, /How to Learn/);
  const zuppa = s.page('recipes/soups/zuppa');
  assert.match(zuppa, /30 min/);
  assert.match(zuppa, /footnote/i, 'footnotes render');
  assert.ok(!s.has('CLAUDE/index.html') && !s.has('recipes/CLAUDE/index.html'), 'CLAUDE.md files are not pages');
  s.cleanup();
});

test('links are rewritten to site addresses, with backlinks', () => {
  const s = site({
    tracked: {
      'a.md': note('A', { body: 'See [B](b.md#part), [Soup](recipes/soups/zuppa.md), [Later](later.md), and [Web](https://example.com).' }),
      'b.md': note('B', { body: '## Part\n\nText.' }),
      'recipes/soups/zuppa.md': recipe('Zuppa', 'soups').replace('[^1]: Any rice.', 'From [A](../../a.md).\n\n[^1]: Any rice.'),
    },
  });
  assert.equal(s.code, 0, s.output);
  const a = s.page('a');
  assert.match(a, /href="\/b\/#part"/);
  assert.match(a, /href="\/recipes\/soups\/zuppa\/"/);
  assert.match(a, /<span class="missing" title="Not written yet">Later<\/span>/);
  assert.match(a, /href="https:\/\/example.com" rel="noreferrer"/);
  assert.match(s.page('b'), /<h2 id="part">/);
  assert.match(s.page('b'), /Backlinks<\/h2>[\s\S]*href="\/a\/"/);
  assert.match(s.page('recipes/soups/zuppa'), /href="\/a\/"/);
  s.cleanup();
});

test('notes with two or more headings get contents, with h3 nested under h2', () => {
  const s = site({
    tracked: {
      'long.md': note('Long', { body: '## Admin\n\n### Domain\n\nText.\n\n## Pages\n\nText.' }),
      'short.md': note('Short', { body: '## Only\n\nText.' }),
      'mixed.md': note('Mixed', { body: '## First\n\nText.\n\n# Part\n\n## Second\n\nText.' }),
      'recipes/soups/zuppa.md': recipe('Zuppa', 'soups').replace('\n[^1]', '\n## Serving\n\nHot.\n\n[^1]'),
    },
  });
  assert.equal(s.code, 0, s.output);
  assert.match(s.page('long'), /<nav class="toc"[^>]*><details open><summary>Contents<\/summary><ol><li><a href="#admin">Admin<\/a><ol><li><a href="#domain">Domain<\/a><\/li><\/ol><\/li><li><a href="#pages">Pages<\/a><\/li><\/ol>/);
  assert.match(s.page('long'), /src="\/_astro\/TocScript[^"]*\.js"/);
  assert.match(s.page('mixed'), /<ol><li><a href="#first">First<\/a><\/li><li class="unnumbered"><a href="#part">Part<\/a><\/li><li><a href="#second">Second<\/a><\/li><\/ol>/, 'only h2 entries are numbered, like the note');
  assert.doesNotMatch(s.page('short'), /class="toc"|TocScript/);
  assert.doesNotMatch(s.page('recipes/soups/zuppa'), /class="toc"/, 'recipes get none');
  assert.match(s.page('recipes/soups/zuppa'), /src="\/_astro\/WakeScript[^"]*\.js"/, 'recipes keep the screen awake');
  assert.doesNotMatch(s.page('long') + s.page('short') + s.page('recipes'), /WakeScript/, "other pages don't");
  assert.match(s.page('long'), /<a class="back" href="\/notes\/">Back<\/a>/, 'back falls back to the section');
  assert.match(s.page('recipes/soups/zuppa'), /<a class="back" href="\/recipes\/">/);
  assert.match(s.page('notes'), /<a class="back" href="\/">/, 'a section page goes up to home');
  assert.doesNotMatch(s.page(''), /class="back"/, 'home has none');
  assert.match(s.page('long'), /src="\/_astro\/BackScript[^"]*\.js"/);
  assert.match(s.page('tags'), /<a class="back" href="\/notes\/">/);
  assert.match(s.page('tags/test'), /<a class="back" href="\/tags\/">/, 'a tag page goes up to the tag list');
  s.cleanup();
});

test('design markup: A to Z row, table wrapper, recipe facts line, theme color', () => {
  const s = site({
    tracked: {
      'apple.md': note('Apple', { body: '| a | b |\n|---|---|\n| 1 | 2 |' }),
      'zebra.md': note('Zebra'),
      '2-numbers.md': note('2 Numbers'),
      'recipes/soups/zuppa.md': recipe('Zuppa', 'soups'),
    },
  });
  assert.equal(s.code, 0, s.output);
  const notes = s.page('notes');
  const az = notes.match(/<nav class="az"[^>]*>(.*?)<\/nav>/)[1];
  const targets = [...az.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(targets, ['other', 'a', 'z']);
  for (const id of targets) assert.match(notes, new RegExp(`<section data-group><h2 id="${id}">`));
  assert.doesNotMatch(notes, /class="az"[^>]*data-group/);
  assert.match(s.page('apple'), /<div class="table-wrap"><table>/);
  assert.match(s.page('recipes/soups/zuppa'), /<p class="facts">30 min · serves 4 · low effort<\/p>/);
  assert.equal(s.page('apple').match(/<meta name="theme-color"[^>]*media=/g).length, 2);
  // One design: a single stylesheet, and no switch.
  const page = s.page('apple');
  assert.equal(page.match(/rel="stylesheet"/g).length, 1);
  assert.doesNotMatch(page, /pad\.css|design\.js|data-design-switch/);
  s.cleanup();
});

test('only tracked files are published, and big attachments stay on the Mac', () => {
  const s = site(
    {
      tracked: {
        'a.md': note('A', { body: '![](<assets/a photo.png>) [Big](assets/big.pdf) [Video](assets/clip.mp4)' }),
        'assets/a photo.png': 'png',
        'assets/big.pdf': 'x'.repeat(2000),
        'assets/unlinked.png': 'png',
      },
      untracked: {
        'voice-memos/memo.md': note('Memo'),
        'apple-notes/thing.md': note('Thing'),
        'journal/2026-12-31.md': note('Diary'),
        'secret.md': note('Secret'),
        'assets/clip.mp4': 'video',
      },
    },
    '--max-bytes=1000',
  );
  assert.equal(s.code, 0, s.output);
  assert.ok(s.has('assets/a photo.png'));
  assert.match(s.page('a'), /src="\/assets\/a%20photo.png"/);
  assert.ok(!s.has('assets/big.pdf'), 'over the size limit');
  assert.ok(!s.has('assets/clip.mp4'), 'not tracked');
  assert.ok(!s.has('assets/unlinked.png'), 'only linked attachments are copied');
  assert.match(s.page('a'), /title="Not published">Big</);
  for (const p of ['voice-memos/memo', 'apple-notes/thing', 'journal/2026-12-31', 'secret']) assert.ok(!s.has(`${p}/index.html`), p);
  const index = fs.readFileSync(path.join(s.out, 'search-notes.json'), 'utf8');
  assert.doesNotMatch(index, /Secret|Memo|Diary/);
  s.cleanup();
});

test('Readwise wikilinks resolve, raw HTML shows as text, and search indexes split', () => {
  const s = site({
    tracked: {
      'a.md': note('A', { body: 'Use <details> here.' }),
      'readwise/book.md': '---\ntitle: "A Book"\nauthor: "Someone"\ncategory: books\n---\n\n> Quote. [[a|Note A]]\n',
    },
  });
  assert.equal(s.code, 0, s.output);
  assert.match(s.page('readwise/book'), /href="\/a\/">Note A</);
  assert.match(s.page('a'), /&lt;details&gt;/);
  assert.match(s.page('readwise'), /Books/);
  const notes = JSON.parse(fs.readFileSync(path.join(s.out, 'search-notes.json'), 'utf8'));
  const rw = JSON.parse(fs.readFileSync(path.join(s.out, 'search-readwise.json'), 'utf8'));
  assert.deepEqual(notes.map((e) => e.id), ['a']);
  assert.deepEqual(rw.map((e) => e.id), ['readwise/book']);
  const search = s.page('search');
  const script = search.match(/src="(\/_astro\/SearchScript[^"]*\.js)"/)?.[1];
  assert.ok(script, 'the search script is a hashed file');
  assert.match(search, /<link rel="stylesheet" href="\/_astro\/[^"]+\.css">/, 'so is the stylesheet');
  assert.match(fs.readFileSync(path.join(s.out, script), 'utf8'), /["'`]alias["'`]/, 'the shared scoring (scripts/lib/score.mjs) is bundled with it');
  assert.equal(s.has('_headers'), false, "the private version's Worker sets caching");
  s.cleanup();
});

test('a note that collides with a site page fails the build', () => {
  const s = site({ tracked: { 'recipes.md': note('Recipes') } });
  assert.equal(s.code, 1);
  assert.match(s.output, /recipes\.md/);
  s.cleanup();
});

// --- the Worker's Access check ---------------------------------------------

const TEAM = 'sam.cloudflareaccess.com';
const AUD = 'aud-tag';
const b64url = (data) => Buffer.from(data).toString('base64url');

async function keyPair(kid) {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  return { kid, privateKey: pair.privateKey, jwk: { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid } };
}

async function sign({ kid, privateKey }, claims) {
  const head = b64url(JSON.stringify({ alg: 'RS256', kid }));
  const body = b64url(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

test('the Worker only serves requests with a valid Access token', async () => {
  const good = await keyPair('k1');
  const other = await keyPair('k2');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), `https://${TEAM}/cdn-cgi/access/certs`);
    return new Response(JSON.stringify({ keys: [good.jwk] }));
  };
  try {
    const env = { TEAM_DOMAIN: TEAM, POLICY_AUD: AUD, ASSETS: { fetch: async () => new Response('page', { headers: { 'Content-Type': 'text/html' } }) } };
    const now = Math.floor(Date.now() / 1000);
    const claims = { aud: [AUD], iss: `https://${TEAM}`, exp: now + 3600, iat: now };
    const ask = (headers, e = env) => worker.fetch(new Request('https://notes.example.workers.dev/', { headers }), e);

    const ok = await ask({ 'Cf-Access-Jwt-Assertion': await sign(good, claims) });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'page');
    assert.equal(ok.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    assert.equal(ok.headers.get('Cache-Control'), 'private, no-cache');
    const at = async (p) => (await worker.fetch(new Request(`https://notes.example.workers.dev${p}`, { headers: { 'Cf-Access-Jwt-Assertion': await sign(good, claims) } }), env)).headers.get('Cache-Control');
    assert.equal(await at('/_astro/BackScript.astro_astro_type_script_index_0_lang.Ab1-x2.js'), 'private, max-age=31536000, immutable', 'hashed files are kept');
    assert.equal(await at('/static/fonts/a.woff2'), 'private, max-age=31536000, immutable', 'fonts are kept');
    assert.equal(await at('/static/icon.svg'), 'private, no-cache', 'an unhashed file is checked each time');
    assert.equal(await at('/assets/photo.png'), 'private, no-cache', 'so is an attachment');
    assert.equal((await ask({ Cookie: `x=1; CF_Authorization=${await sign(good, claims)}` })).status, 200, 'cookie works too');

    const from = async (p, headers) => worker.fetch(new Request(`https://notes.example.workers.dev${p}`, { headers: headers ?? { 'Cf-Access-Jwt-Assertion': await sign(good, claims) } }), env);
    const moved = await from('/movies/?view=favorite&genre=Westerns&sort=rank');
    assert.equal(moved.status, 301);
    assert.equal(moved.headers.get('Location'), '/watchlist/?view=favorite&genre=Westerns&sort=rank', 'a saved view keeps its filters');
    assert.equal(moved.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    for (const p of ['/movies', '/movies/', '/watch-list', '/watch-list/']) assert.equal((await from(p)).headers.get('Location'), '/watchlist/', p);
    for (const p of ['/movies/x/', '/movies-ive-seen/', '/watchlist/', '/constructor']) assert.equal((await from(p)).status, 200, `${p} is served`);
    assert.equal((await from('/movies/', {})).status, 403, 'no token, no redirect');

    assert.equal((await ask({})).status, 403, 'no token');
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': 'junk' })).status, 403, 'garbage');
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': await sign(other, claims) })).status, 403, 'unknown key');
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': await sign({ ...other, kid: 'k1' }, claims) })).status, 403, 'bad signature');
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': await sign(good, { ...claims, aud: ['other-app'] }) })).status, 403, 'wrong app');
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': await sign(good, { ...claims, iss: 'https://evil.example' }) })).status, 403, 'wrong issuer');
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': await sign(good, { ...claims, exp: now - 10 }) })).status, 403, 'expired');
    const unset = { ...env, TEAM_DOMAIN: '', POLICY_AUD: '' };
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': await sign(good, claims) }, unset)).status, 403, 'not configured');
    assert.equal(await validAccessToken(undefined, env), false);
    assert.equal((await ask({ 'Cf-Access-Jwt-Assertion': '', Cookie: `CF_Authorization=${await sign(good, claims)}` })).status, 200, 'an empty header falls back to the cookie');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('unknown keys refetch the certs at most once a minute', async () => {
  const team = 'refetch.cloudflareaccess.com';
  const good = await keyPair('k1');
  const stranger = await keyPair('k9');
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches++;
    return new Response(JSON.stringify({ keys: [good.jwk] }));
  };
  try {
    const env = { TEAM_DOMAIN: team, POLICY_AUD: AUD };
    const now = Math.floor(Date.now() / 1000);
    const token = await sign(stranger, { aud: [AUD], iss: `https://${team}`, exp: now + 3600 });
    assert.equal(await validAccessToken(token, env, now), false);
    assert.equal(fetches, 2, 'the first load, then one refetch');
    assert.equal(await validAccessToken(token, env, now + 10), false);
    assert.equal(fetches, 2, 'no refetch within the minute');
    assert.equal(await validAccessToken(token, env, now + 61), false);
    assert.equal(fetches, 3, 'a refetch after it');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('heading ids, tag pages, root links, and Windows line endings', () => {
  const s = site({
    tracked: {
      'a.md': note('A', { tags: ['Foam', 'x'], body: '## Q & A\n\n## Sam\'s list\n\n## !!!\n\n## ???\n\n[Pic](/assets/p.png)' }),
      'b.md': note('B', { tags: ['foam'] }).replaceAll('\n', '\r\n'),
      'c.md': note('C', { tags: ['Foam'] }),
      'assets/p.png': 'png',
    },
  });
  assert.equal(s.code, 0, s.output);
  const a = s.page('a');
  for (const id of ['q-a', 'sams-list', 'section', 'section-2']) assert.match(a, new RegExp(`id="${id}"`));
  assert.match(a, /href="\/assets\/p.png"/, 'a leading slash means the notebook root');
  assert.match(a, /href="\/tags\/foam\/">Foam</);
  assert.match(s.page('b'), /<h1>B<\/h1>/, 'front matter read despite CRLF');
  const foam = s.page('tags/foam');
  assert.match(foam, /<h1>Foam<\/h1>/, 'named with the commonest spelling');
  assert.match(foam, /3 notes/);
  assert.equal(s.has('tags/Foam/index.html') && fs.readdirSync(path.join(s.out, 'tags')).includes('Foam'), false);
  s.cleanup();
});

test('a tag that could write outside tags/ fails the build', () => {
  const s = site({ tracked: { 'a.md': note('A', { tags: ['idea/../..'] }) } });
  assert.equal(s.code, 1);
  assert.match(s.output, /a\.md/);
  s.cleanup();
  const ok = site({ tracked: { 'a.md': note('A', { tags: ['idea/emergence'] }) } });
  assert.equal(ok.code, 0, ok.output);
  assert.ok(ok.has('tags/idea/emergence/index.html'), 'pattern tags still work');
  assert.match(ok.page('a'), /href="\/tags\/idea\/emergence\/"/, 'links keep the slash, not %2F');
  ok.cleanup();
});

test('--public builds the demo: indexable, with a footer linking the code', () => {
  const s = site({ tracked: { 'welcome.md': note('Welcome') } }, '--public');
  assert.equal(s.code, 0, s.output);
  const home = fs.readFileSync(path.join(s.out, 'index.html'), 'utf8');
  assert.doesNotMatch(home, /name="robots"/);
  assert.match(home, /href="\/welcome\/">Welcome/);
  assert.match(s.page('welcome'), /class="site-foot"><p>Made by <a href="https:\/\/samfeldstein\.com">Sam Feldstein<\/a>.*github\.com/);
  assert.match(s.page('welcome'), /<meta name="author" content="Sam Feldstein">/);
  assert.match(home, /<h1 class="visually-hidden">Notebook<\/h1>/, 'the home page has its one h1');
  assert.match(s.page('welcome'), /<meta name="description" content="[^"]+">/);
  assert.match(s.page('welcome'), /<link rel="canonical" href="https:\/\/[^"]+\/welcome\/">/);
  assert.match(fs.readFileSync(path.join(s.out, 'sitemap.xml'), 'utf8'), /<loc>https:\/\/[^<]+\/welcome\/<\/loc>/);
  const priv = site({ tracked: { 'welcome.md': note('Welcome') } });
  assert.match(priv.page('welcome'), /name="robots" content="noindex/);
  assert.doesNotMatch(priv.page('welcome'), /site-foot|rel="canonical"|name="author"/);
  assert.equal(fs.existsSync(path.join(priv.out, 'sitemap.xml')), false, 'the private version has no sitemap');
  s.cleanup();
  priv.cleanup();
});

test('every internal link, script, stylesheet, font, and icon exists in the output', () => {
  const s = site({
    tracked: {
      'a.md': note('A', { body: '## One\n\n## Two\n\n![](assets/p.png) [B](b.md)' }),
      'b.md': note('B'),
      'assets/p.png': 'png',
      'recipes/soups/zuppa.md': recipe('Zuppa', 'soups'),
      'readwise/book.md': '---\ntitle: "A Book"\ncategory: books\n---\n\n> Quote.\n',
    },
  });
  assert.equal(s.code, 0, s.output);
  const missing = [...internalLinks(s.out)].filter(([target]) => {
    const file = path.join(s.out, target);
    return !(fs.existsSync(file) && (fs.statSync(file).isFile() || fs.existsSync(path.join(file, 'index.html'))));
  });
  assert.deepEqual(missing.map(([t, from]) => `${t} (from ${[...from][0]})`), []);
  const links = [...internalLinks(s.out).keys()];
  assert.ok(links.some((l) => l.startsWith('/static/fonts/')), 'fonts are linked from the CSS');
  assert.ok(links.some((l) => /^\/_astro\/.+\.css$/.test(l)), 'the stylesheet is checked');
  s.cleanup();
});

test('with no --root, --public builds the real demo notes', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-demo-'));
  const output = execFileSync('node', [BUILD, '--public', `--out=${out}`], { encoding: 'utf8', stdio: 'pipe' });
  assert.ok(fs.existsSync(path.join(out, 'welcome', 'index.html')), output);
  assert.match(output, /Built \d+ notes/);
  fs.rmSync(out, { recursive: true, force: true });
});

test('ids with spaces and accents keep their folders; #, %, and ? fail the build', () => {
  const s = site({ tracked: { 'café notes.md': note('Café Notes'), 'a.md': note('A', { body: '[Café](<café notes.md>)' }) } });
  assert.equal(s.code, 0, s.output);
  assert.match(s.page('café notes'), /<h1>Café Notes<\/h1>/);
  assert.match(s.page('a'), /href="\/caf%C3%A9%20notes\/"/);
  s.cleanup();
  const bad = site({ tracked: { 'c#.md': note('C Sharp') } });
  assert.equal(bad.code, 1);
  assert.match(bad.output, /c#\.md/);
  bad.cleanup();
  const tag = site({ tracked: { 'a.md': note('A', { tags: ['c#'] }) } });
  assert.equal(tag.code, 1);
  assert.match(tag.output, /a\.md/);
  tag.cleanup();
});

test('a failed build keeps the last good one, and a deleted note loses its page', () => {
  const s = site({ tracked: { 'a.md': note('A'), 'b.md': note('B') } });
  assert.equal(s.code, 0, s.output);
  s.rebuild({ 'notes.md': note('Notes') });
  assert.equal(s.code, 1, 'a collision fails');
  assert.ok(s.has('a/index.html') && s.has('b/index.html'), 'the previous build is still there');
  s.rebuild({ 'notes.md': null, 'b.md': null });
  assert.equal(s.code, 0, s.output);
  assert.ok(s.has('a/index.html'));
  assert.ok(!s.has('b/index.html'), 'b is gone');
  assert.ok(!fs.existsSync(`${s.out}.next`) && !fs.existsSync(`${s.out}.old`), 'no leftover folders');
  s.cleanup();
});

test('an empty source_url shows no Original link', () => {
  const s = site({ tracked: { 'readwise/book.md': '---\ntitle: "A Book"\nsource_url:\ncategory: books\n---\n\n> Quote.\n' } });
  assert.equal(s.code, 0, s.output);
  assert.doesNotMatch(s.page('readwise/book'), />Original</);
  s.cleanup();
});

// Runs src/scripts/wake.js against a fake browser: document events, visibility, and navigator.wakeLock.
function wakePage({ supported = true, throws = false } = {}) {
  const listeners = { window: {}, document: {} };
  const requests = [];
  // pageshow fires on window; the rest on document.
  const page = {
    visibility: 'visible',
    requests,
    fire: (type) => (listeners[type === 'pageshow' ? 'window' : 'document'][type] ?? []).forEach((f) => f({ type })),
    // Each request waits for the test to grant or refuse it.
    grant: (i = requests.length - 1) => requests[i].resolve(),
    refuse: (i = requests.length - 1) => requests[i].reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })),
    settle: () => new Promise((r) => setImmediate(r)),
  };
  const on = (table) => (type, f) => (listeners[table][type] ??= []).push(f);
  const document = { addEventListener: on('document'), get visibilityState() { return page.visibility; } };
  const navigator = supported ? {
    wakeLock: {
      request(kind) {
        assert.equal(kind, 'screen');
        if (throws) throw new TypeError('not today');
        let resolve, reject;
        const sentinel = { released: false };
        const promise = new Promise((res, rej) => { resolve = () => res(sentinel); reject = rej; });
        requests.push({ sentinel, resolve, reject });
        return promise;
      },
    },
  } : {};
  const code = fs.readFileSync(path.join(path.dirname(BUILD), 'src', 'scripts', 'wake.js'), 'utf8');
  vm.runInNewContext(code, { document, navigator, addEventListener: on('window') });
  return page;
}

test('wake.js does nothing where the browser has no wake lock', () => {
  const page = wakePage({ supported: false });
  for (const t of ['pageshow', 'visibilitychange', 'pointerup', 'touchend', 'keydown']) page.fire(t);
  assert.equal(page.requests.length, 0);
});

test('wake.js asks for a lock when the page shows, and not again while it holds one', async () => {
  const page = wakePage();
  assert.equal(page.requests.length, 0, 'nothing before the page shows');
  page.fire('pageshow');
  assert.equal(page.requests.length, 1);
  page.grant();
  await page.settle();
  for (const t of ['pointerup', 'touchend', 'keydown', 'visibilitychange', 'pageshow']) page.fire(t);
  assert.equal(page.requests.length, 1, 'a held lock is kept, not asked for again');
});

test('wake.js ignores a refusal and tries again on the next tap or key', async () => {
  const rejections = [];
  const onRejection = (e) => rejections.push(e);
  process.on('unhandledRejection', onRejection);
  try {
    const page = wakePage();
    page.fire('pageshow');
    page.refuse();
    await page.settle();
    page.fire('touchend');
    assert.equal(page.requests.length, 2, 'a tap asks again (iPhone needs one)');
    page.refuse();
    await page.settle();
    page.fire('pointerup');
    page.grant();
    await page.settle();
    page.fire('keydown');
    assert.equal(page.requests.length, 3);
    await page.settle();
    assert.deepEqual(rejections, [], 'refusals stay quiet');
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('wake.js takes the lock back when the page is visible again, never while hidden', async () => {
  const page = wakePage();
  page.fire('pageshow');
  page.grant();
  await page.settle();
  page.requests[0].sentinel.released = true; // the browser lets go when the page hides
  page.visibility = 'hidden';
  page.fire('visibilitychange');
  page.fire('touchend');
  assert.equal(page.requests.length, 1, 'no request while hidden');
  page.visibility = 'visible';
  page.fire('visibilitychange');
  assert.equal(page.requests.length, 2);
  page.grant();
  await page.settle();
  page.requests[1].sentinel.released = true;
  page.fire('pageshow');
  assert.equal(page.requests.length, 3, 'a page restored from the back-forward cache asks again');
});

test('wake.js stays quiet if the request throws instead of rejecting', () => {
  const page = wakePage({ throws: true });
  assert.doesNotThrow(() => page.fire('pageshow'));
  assert.doesNotThrow(() => page.fire('touchend'));
});

test('recipe pages render ingredients, equipment, and steps from front matter', () => {
  const grouped = `---\ntitle: Cheesecake\ncreated: 2026-01-01\ntags: [desserts]\ntotal_minutes: 90\nservings: 12\neffort: high\ningredients:\n  Crust:\n    - qty: 1 1/2 cups\n      item: graham cracker crumbs\n  Filling:\n    - qty: 4 (8 oz)\n      item: packages cream cheese\n      note: softened\nequipment:\n  - 9-inch springform pan\nsteps:\n  - |-\n    Press the **1 1/2 cups graham cracker crumbs** into the pan. See [Tips](../../tips.md).[^1]\n  - |-\n    Beat the **cream cheese**: smooth.\n\n    Then rest it.\n---\n\n## Notes\n\nGood cold.\n\n[^1]: Press firmly.\n`;
  const s = site({
    tracked: {
      'tips.md': note('Tips'),
      'recipes/desserts/cheesecake.md': grouped,
      'recipes/desserts/later.md': '---\ntitle: Later\ncreated: 2026-01-01\ntags: [desserts, placeholder]\n---\n\nSteps to come.\n',
      'recipes/desserts/long.md': `---\ntitle: Long\ncreated: 2026-01-01\ntags: [desserts]\ningredients:\n  - item: flour\nsteps:\n${Array.from({ length: 9 }, (_, n) => `  - |-\n    Step ${n + 1}.\n`).join('')}  - |-\n    Step ten.\n\n    The tenth's second paragraph.\n---\n`,
    },
  });
  assert.equal(s.code, 0, s.output);
  const page = s.page('recipes/desserts/cheesecake');
  const order = ['id="ingredients"', 'id="crust"', 'graham cracker crumbs</li>', 'id="filling"', '4 (8 oz) packages cream cheese, softened</li>', 'id="equipment"', '9-inch springform pan</li>', 'id="instructions"', 'id="notes"'].map((t) => page.indexOf(t));
  assert.ok(order.every((i, n) => i > -1 && (n === 0 || i > order[n - 1])), `sections in order: ${order}`);
  assert.match(page, /<ol>\s*<li>(<p>)?Press the <strong>1 1\/2 cups graham cracker crumbs<\/strong>/);
  assert.match(page, /<p>Then rest it\.<\/p>\s*<\/li>/, 'a step with two paragraphs stays one list item');
  const long = s.page('recipes/desserts/long');
  assert.match(long, /<p>The tenth&#39;s second paragraph\.<\/p>\s*<\/li>\s*<\/ol>/, 'from step 10 on, a second paragraph stays in its step');
  assert.match(page, /href="\/tips\/"/, 'a link in a step resolves');
  assert.match(s.page('tips'), /Backlinks<\/h2>[\s\S]*Cheesecake/, 'and counts as a backlink');
  assert.match(page, /Press firmly/, 'a footnote mark in a step pairs with its definition in the body');
  assert.match(page, /href="#footnote-1"|data-footnote-ref/, 'the mark links to it');
  assert.match(s.page('recipes/desserts/later'), /Steps to come/, 'a placeholder builds');
  const index = JSON.parse(fs.readFileSync(path.join(s.out, 'search-notes.json'), 'utf8')).find((e) => e.id === 'recipes/desserts/cheesecake');
  assert.match(index.body, /springform/);
  assert.match(index.body, /graham cracker crumbs/);
  assert.doesNotMatch(index.body, /item:|qty:/);
  s.cleanup();
});

test('a recipe with no steps, or with front matter that is not valid YAML, fails the build', () => {
  const nosteps = site({ tracked: { 'recipes/soups/s.md': '---\ntitle: S\ncreated: 2026-01-01\ntags: [soups]\ningredients:\n  - item: rice\n---\n\n' } });
  assert.equal(nosteps.code, 1);
  assert.match(nosteps.output, /recipes\/soups\/s\.md/);
  assert.match(nosteps.output, /no steps/);
  nosteps.cleanup();
  const bad = site({ tracked: { 'recipes/soups/s.md': '---\ntitle: S\ntags: [soups]\ningredients:\n  - item: rice\n   x: y\n---\n\n' } });
  assert.equal(bad.code, 1);
  assert.match(bad.output, /recipes\/soups\/s\.md/);
  bad.cleanup();
});

test('task items render as labelled, disabled boxes, and only pages with tasks get the Reset bar and script', () => {
  const s = site({
    tracked: {
      'tasks.md': note('Tasks', { body: '- [ ] Hat\n- [x] [Snacks](plain.md) and `code`\n  - [ ] Nested\n- Plain bullet\n- [ ]\n\n1. [ ] Open it.[^1]\n\n[^1]: Today.' }),
      'loose.md': note('Loose', { body: '- [ ] One\n\n  More about one.\n\n- [x] Two' }),
      'long.md': note('Long', { body: '## Build\n\n- [ ] Favicon\n\n## Launch\n\n- [ ] DNS' }),
      'plain.md': note('Plain', { body: '- [Tasks](tasks.md)\n- Two' }),
    },
  });
  assert.equal(s.code, 0, s.output);
  const tasks = s.page('tasks');
  assert.match(tasks, /<li class="task"><label><input autocomplete="off" disabled type="checkbox">Hat<\/label><\/li>/);
  assert.match(tasks, /<li class="task"><label><input autocomplete="off" checked disabled type="checkbox"><a href="\/plain\/">Snacks<\/a> and <code>code<\/code><\/label><ul>\n<li class="task"><label><input autocomplete="off" disabled type="checkbox">Nested<\/label><\/li>/, 'a nested list stays outside the label');
  assert.match(tasks, /<li>Plain bullet<\/li>/);
  assert.match(tasks, /<li>\[ \]<\/li>/, 'a box with no text is a plain bullet in GFM');
  assert.match(tasks, /<ol>\n<li class="task"><label><input autocomplete="off" disabled type="checkbox">Open it\.<sup>/, 'ordered tasks, footnote ref inside the label');
  assert.match(s.page('loose'), /<li class="task"><p><label><input autocomplete="off" disabled type="checkbox">One<\/label><\/p>\n<p>More about one\.<\/p>/);
  for (const id of ['tasks', 'loose', 'long']) {
    assert.match(s.page(id), /<p class="ticks" hidden>Ticks stay on this device\. <button type="button">Reset ticks<\/button><\/p>/, id);
    assert.match(s.page(id), /src="\/_astro\/TicksScript[^"]*\.js"/, id);
  }
  assert.match(s.page('long'), /src="\/_astro\/TocScript[^"]*\.js"/, 'contents and ticks load together');
  assert.doesNotMatch(s.page('plain'), /class="ticks"|TicksScript|type="checkbox"/);
  s.cleanup();
});

// Runs src/scripts/ticks.js against a fake page: task boxes, the Reset bar, and localStorage.
function ticksPage(items, { url = '/hiking/', stored, storage = 'ok', bar = true } = {}) {
  const store = new Map(stored === undefined ? [] : [[`ticks:${url}`, typeof stored === 'string' ? stored : JSON.stringify(stored)]]);
  const boxes = items.map(([text, checked = false, shown = checked]) => {
    const handlers = [];
    return {
      defaultChecked: checked, checked: shown, disabled: true,
      parentElement: { textContent: text },
      addEventListener: (type, f) => type === 'change' && handlers.push(f),
      tap() { this.checked = !this.checked; handlers.forEach((f) => f()); },
    };
  });
  const clicks = [];
  const button = { addEventListener: (type, f) => type === 'click' && clicks.push(f) };
  const page = {
    boxes, store,
    bar: bar ? { hidden: true, querySelector: () => button } : null,
    reset: () => clicks.forEach((f) => f()),
    saved: () => (store.has(`ticks:${url}`) ? JSON.parse(store.get(`ticks:${url}`)) : undefined),
  };
  const localStorage = {
    getItem: (k) => { if (storage === 'full') throw new Error('denied'); return store.get(k) ?? null; },
    setItem: (k, v) => { if (storage === 'full') throw new Error('quota'); store.set(k, String(v)); },
    removeItem: (k) => store.delete(k),
  };
  const context = {
    document: { querySelectorAll: () => boxes, querySelector: () => page.bar },
    location: { pathname: url },
  };
  Object.defineProperty(context, 'localStorage', { get() { if (storage === 'blocked') throw new Error('SecurityError'); return localStorage; } });
  const code = fs.readFileSync(path.join(path.dirname(BUILD), 'src', 'scripts', 'ticks.js'), 'utf8');
  vm.runInNewContext(code, context);
  return page;
}

test('ticks.js enables the boxes, shows the bar, and saves only boxes that differ from the note', () => {
  const page = ticksPage([['Hat'], ['Water', true]]);
  assert.deepEqual(page.boxes.map((b) => b.disabled), [false, false]);
  assert.equal(page.bar.hidden, false);
  assert.equal(page.saved(), undefined, 'nothing stored before a tap');
  page.boxes[0].tap();
  page.boxes[1].tap();
  assert.deepEqual(page.saved(), { Hat: true, Water: false });
  page.boxes[0].tap();
  assert.deepEqual(page.saved(), { Water: false }, 'back to the note’s state is no longer stored');
  page.boxes[1].tap();
  assert.equal(page.saved(), undefined, 'an empty record is removed');
});

test('ticks.js restores saved ticks, keyed by text, and sets every box (not just saved ones)', () => {
  const page = ticksPage([['  Water\n  bottle '], ['Hat'], ['Book', true]], { stored: { 'Water bottle': true } });
  assert.deepEqual(page.boxes.map((b) => b.checked), [true, false, true]);
  // A browser that restored form state on reload: boxes with no saved tick go back to the note.
  const restored = ticksPage([['Hat', false, true], ['Book', true, false]]);
  assert.deepEqual(restored.boxes.map((b) => b.checked), [false, true]);
});

test('ticks.js prunes saved ticks for items gone from the note or now matching it', () => {
  const page = ticksPage([['Hat', true], ['Water']], { stored: { Hat: true, Sunscreen: true, Water: true } });
  assert.deepEqual(page.boxes.map((b) => b.checked), [true, true]);
  assert.deepEqual(page.saved(), { Water: true });
});

test('ticks.js tells duplicate items apart by their order', () => {
  const page = ticksPage([['Check'], ['Check'], ['Check']], { stored: { 'Check #2': true } });
  assert.deepEqual(page.boxes.map((b) => b.checked), [false, true, false]);
  page.boxes[2].tap();
  assert.deepEqual(page.saved(), { 'Check #2': true, 'Check #3': true });
});

test('ticks.js Reset puts every box back to the note and clears the record', () => {
  const page = ticksPage([['Hat'], ['Water', true]], { stored: { Hat: true, Water: false } });
  page.reset();
  assert.deepEqual(page.boxes.map((b) => b.checked), [false, true]);
  assert.equal(page.saved(), undefined);
  page.boxes[0].tap();
  assert.deepEqual(page.saved(), { Hat: true }, 'ticking after a reset saves again');
});

test('ticks.js keeps working without storage, and ignores a damaged record', () => {
  for (const storage of ['blocked', 'full']) {
    const page = ticksPage([['Hat']], { storage });
    assert.doesNotThrow(() => page.boxes[0].tap(), storage);
    assert.equal(page.boxes[0].checked, true);
    assert.doesNotThrow(() => page.reset());
    assert.equal(page.boxes[0].checked, false);
  }
  for (const stored of ['not json', '[true]', 'null', '{"Hat":"yes"}']) {
    const page = ticksPage([['Hat']], { stored });
    assert.equal(page.boxes[0].checked, false, stored);
    page.boxes[0].tap();
    assert.deepEqual(page.saved(), { Hat: true }, stored);
  }
});

test('ticks.js does nothing on a page with no boxes or no bar', () => {
  const none = ticksPage([]);
  assert.equal(none.bar.hidden, true);
  const noBar = ticksPage([['Hat']], { bar: false });
  assert.equal(noBar.boxes[0].disabled, true);
});

test('the old Grocery List worker is replaced by one that deletes its saved copy and removes itself', async () => {
  const code = fs.readFileSync(path.join(path.dirname(BUILD), 'public', 'grocery-list', 'sw.js'), 'utf8');
  const run = async (deleteCache) => {
    const handlers = {};
    const names = new Set(['grocery-v1', 'grocery-v2', 'other']);
    const calls = [];
    const pending = [];
    vm.runInNewContext(code, {
      self: {
        addEventListener: (type, f) => { handlers[type] = f; },
        skipWaiting: () => calls.push('skipWaiting'),
        registration: { unregister: () => calls.push('unregister') },
      },
      caches: { keys: async () => [...names], delete: (n) => deleteCache(names, n) },
      // No fetch here, so an install that used it would throw.
    });
    const event = { waitUntil: (p) => pending.push(p) };
    handlers.install(event);
    handlers.activate(event);
    await Promise.allSettled(pending);
    assert.equal(handlers.fetch, undefined, 'pages load from the network again');
    assert.deepEqual(calls, ['skipWaiting', 'unregister']);
    return [...names];
  };
  assert.deepEqual(await run(async (names, n) => names.delete(n)), ['other']);
  await run(async () => { throw new Error('storage error'); });
});

test('the cleanup worker is published at the Grocery List page\'s old address', () => {
  const s = site({ tracked: { 'hiking.md': note('Hiking', { body: '- [ ] Hat\n' }), 'recipes/entrees/rice.md': recipe('Rice', 'entrees') } });
  assert.equal(s.code, 0, s.output);
  assert.ok(s.has('grocery-list/sw.js'));
  s.cleanup();
});
