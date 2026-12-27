// The reading list's data: data/books.yaml, one entry per book, short story, or series. A note
// (Reading List) holds marker lines, `<!-- books: <list name> ... -->`, that expandBooks replaces with the
// generated list when the note is read, by the notes CLI (scripts/notes.mjs) and by the site
// (site/src/lib/notebook.mjs). Shared by both, so it imports only films.mjs, which has no imports.
//
// Fields (every value is a string; the file is read with js-yaml's FAILSAFE_SCHEMA):
//   title    plain text
//   author   optional
//   kind     story or series; left out for a book
//   genres   one or more names from films.mjs's GENRES, separated by "; ", the main one first
//   editions the notable editions Claude suggested: { print, audio }, both optional, inline Markdown.
//            Lists show them only while the book is wanted. No Libby waits, which go stale.
//   want     on the reading list: { why, reread }. why is inline Markdown (links written as if
//            from a root note); reread: yes puts it under To reread.
//   read     finished: { date, comment }, both optional; date is YYYY-MM-DD, the last time read.

import { filmKey, escapeTitle, inOrder, genreProblems, tidyGenres } from './films.mjs';

export const BOOKS_FILE = 'data/books.yaml';
export const KINDS = ['story', 'series']; // no kind: a book

// Each field's keys, in the order the file is written.
const SHAPE = {
  title: null,
  author: null,
  kind: null,
  genres: null,
  editions: ['print', 'audio'],
  want: ['why', 'reread'],
  read: ['date', 'comment'],
};

// --kind=book on the command line means no kind.
const kindOf = (kind) => (kind === 'book' ? undefined : kind);

// One key per book: the title folded like a film's (case, punctuation, curly apostrophes, and a
// leading The, A, or An don't count) plus its kind, so a series and its first book are two entries.
const titleKey = (title) => filmKey(title).slice(0, -1).replace(/^(the|a|an) (?=.)/, '');
export const bookKey = (title, kind) => `${titleKey(title)}|${kindOf(kind) ?? ''}`;

// The entry for a title: { entry } or { ambiguous } or {}. With a kind (book, story, or series),
// only an entry of that kind matches; without one, a title that fits more than one entry is ambiguous.
export function findBook(books, title, kind) {
  if (kind !== undefined) {
    const entry = books.find((b) => bookKey(b.title, b.kind) === bookKey(title, kind));
    return entry ? { entry } : {};
  }
  const same = books.filter((b) => titleKey(b.title) === titleKey(title));
  if (same.length > 1) return { ambiguous: same };
  return same[0] ? { entry: same[0] } : {};
}

// The entry with its keys in the file's order, so writing the file is canonical.
function orderEntry(entry) {
  const out = {};
  for (const [key, sub] of Object.entries(SHAPE)) {
    if (entry[key] === undefined) continue;
    if (!sub || typeof entry[key] !== 'object') out[key] = entry[key];
    else out[key] = inOrder(entry[key], sub);
  }
  for (const key of Object.keys(entry)) if (!(key in SHAPE)) out[key] = entry[key];
  return out;
}

// The file's text for a list of entries. yaml is js-yaml, passed in so this module needs no package.
export const dumpBooks = (yaml, books) =>
  books.length ? yaml.dump(books.map(orderEntry), { schema: yaml.FAILSAFE_SCHEMA, lineWidth: -1, noRefs: true }) : '[]\n';

export function loadBooksText(yaml, text) {
  const books = yaml.load(text, { schema: yaml.FAILSAFE_SCHEMA }) ?? [];
  if (Array.isArray(books)) books.forEach(tidyGenres);
  return books;
}

// Problems with the entries, as strings. structural leaves out the consistency rules (duplicates,
// entries on no list, a read book still on the list, genres), which notes check reports: the site build
// fails only on shape errors, and a failed build leaves the last deploy live.
export function bookProblems(books, { structural = false } = {}) {
  if (!Array.isArray(books)) return ['should be a list of entries'];
  const problems = [];
  const keys = new Map();
  books.forEach((b, i) => {
    const where = `entry ${i + 1}${b && typeof b.title === 'string' ? ` (${b.title})` : ''}`;
    const add = (issue) => problems.push(`${where}: ${issue}`);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return add('should be a mapping');
    if (typeof b.title !== 'string' || !b.title.trim()) add('has no title');
    for (const [key, value] of Object.entries(b)) {
      if (!(key in SHAPE)) {
        add(`unknown field "${key}"`);
        continue;
      }
      const sub = SHAPE[key];
      if (!sub) {
        if (typeof value !== 'string') add(`"${key}" should be text`);
        continue;
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        add(`"${key}" should be a mapping`);
        continue;
      }
      for (const [k, v] of Object.entries(value)) {
        if (!sub.includes(k)) add(`unknown field "${key}.${k}"`);
        else if (typeof v !== 'string') add(`"${key}.${k}" should be text`);
      }
    }
    if (b.kind !== undefined && !KINDS.includes(b.kind)) add(`kind "${b.kind}" should be ${KINDS.join(' or ')}, or left out for a book`);
    if (b.want && typeof b.want === 'object' && b.want.reread !== undefined && b.want.reread !== 'yes') add('want.reread should be yes, or left out');
    if (typeof b.read?.date === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(b.read.date)) add(`read.date "${b.read.date}" should be YYYY-MM-DD`);
    if (structural) return;
    genreProblems(b, 'book').forEach(add);
    if (!b.want && !b.read) add('is on no list (want, read)');
    if (b.want && b.read && b.want.reread !== 'yes') add('is read but still on the reading list: drop want, or set want.reread: yes to reread it');
    if (typeof b.title === 'string') {
      const key = bookKey(b.title, b.kind);
      keys.set(key, [...(keys.get(key) ?? []), i + 1]);
    }
  });
  if (structural) return problems;
  for (const [key, entries] of keys) if (entries.length > 1) problems.push(`entries ${entries.join(', ')} are the same book`);
  return problems;
}

// --- generated lists ---------------------------------------------------------

// The title as the reading list writes it: a story in quotes (the comma inside, before an author),
// a book or series in italics, then the author.
function titleText(b) {
  const title = String(b.title ?? '');
  const author = b.author ? `, ${escapeTitle(String(b.author))}` : '';
  if (b.kind === 'story') return b.author ? `"${escapeTitle(title)},"${author.slice(1)}` : `"${escapeTitle(title)}"`;
  return `*${escapeTitle(title)}*${b.kind === 'series' ? ' series' : ''}${author}`;
}

const withText = (line, text) => (text ? `${line}: ${text}` : line);

// A book's edition picks, print first: [{ label, text }].
export const editionsOf = (b) => ['print', 'audio'].filter((k) => b.editions?.[k]).map((k) => ({ label: k === 'print' ? 'Print' : 'Audio', text: b.editions[k] }));

// The line with the edition picks after it, as sentences: "Print: ... Audio: ...".
function withEditions(line, b) {
  const picks = editionsOf(b).map(({ label, text }) => `${label}: ${text}`).join(' ');
  if (!picks) return line;
  // A line that ends in a title or a quote mark may end its sentence just inside it.
  const ended = /[.!?]["”)*]*$/.test(line) ? line : line.endsWith('"') ? `${line.slice(0, -1)}."` : `${line}.`;
  return `${ended} ${picks}`;
}

const wantList = (test) => ({
  filter: (b) => b.want && test(b),
  line: (b) => withEditions(withText(`- ${titleText(b)}`, b.want.why), b),
});

export const LISTS = {
  // In file order: book add puts a new book at the end.
  'to-read': wantList((b) => b.want.reread !== 'yes'),
  'to-reread': wantList((b) => b.want.reread === 'yes'),
  read: {
    filter: (b) => b.read,
    // Newest first; books with no date after, in file order.
    sort: (a, b) => (b.b.read.date ?? '').localeCompare(a.b.read.date ?? '') || a.i - b.i,
    line: (b) => withText(`- ${titleText(b)}${b.read.date ? ` (read ${b.read.date})` : ''}`, b.read.comment),
  },
};

// The whole reading list, under its headings. Reading List's one marker is this; the site shows it
// with filters instead (site/src/lib/book-rows.mjs).
export const WHOLE_LIST = 'all';
const SECTIONS = [['To read', 'to-read'], ['To reread', 'to-reread'], ['Read', 'read']];
LISTS[WHOLE_LIST] = {
  filter: (b) => b.want || b.read,
  render: (books) => SECTIONS.map(([heading, name]) => `## ${heading}\n\n${renderList(name, books)}`).join('\n\n'),
};

const MARKER = /^<!-- books: ([a-z-]+)\b.*-->[ \t]*$/;

// The list names a note's markers use.
export const bookMarkers = (body) =>
  body
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => line.match(MARKER)?.[1])
    .filter(Boolean);

// The Markdown for one list. An empty list says so, so a heading is never left bare on the phone.
export function renderList(name, books) {
  const list = LISTS[name];
  if (list.render) return list.render(books);
  // A malformed entry (check reports it) is skipped, so one bad hand edit can't stop every command.
  const items = books.map((b, i) => ({ b, i })).filter(({ b }) => b && typeof b === 'object' && list.filter(b));
  if (list.sort) items.sort(list.sort);
  return items.length ? items.map(({ b }) => list.line(b)).join('\n') : 'None yet.';
}

// The body without its whole-list marker, for the site, which shows that list itself.
export const withoutWholeList = (body) =>
  body
    .split('\n')
    .filter((line) => line.replace(/\r$/, '').match(MARKER)?.[1] !== WHOLE_LIST)
    .join('\n');

// The body with each known marker line replaced by its list. Unknown names are left as they are
// (check reports them, and the site build fails on them).
export function expandBooks(body, books) {
  if (!body.includes('<!-- books:')) return body;
  return body
    .split('\n')
    .map((line) => {
      const name = line.replace(/\r$/, '').match(MARKER)?.[1];
      return name && LISTS[name] ? renderList(name, books) : line;
    })
    .join('\n');
}
