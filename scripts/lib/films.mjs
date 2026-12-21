// The movie lists' data: data/films.yaml, one entry per film, show, or film series. The five movie
// list notes (Watch List, Movies I've Seen, Favorite Movies, Watch Party Movies, Movies to Watch
// with Kate) hold marker lines, `<!-- films: <list name> ... -->`, that expandFilms replaces with
// the generated list when a note is read, by the notes CLI (scripts/notes.mjs) and by the site
// (site/src/lib/notebook.mjs). Shared by both, so no Node imports.
//
// An entry is on a list only if it has that list's field: watch, seen, favorite, party, or kate.
// Every value is a string (the file is read with js-yaml's FAILSAFE_SCHEMA). `title` is plain text;
// `why`, `comment`, and `text` are inline Markdown, with links written as if from a root note.

export const FILMS_FILE = 'data/films.yaml';

// Movies I've Seen's genre headings, in the note's order.
export const GENRES = [
  'Westerns',
  'Action and thrillers',
  'Adventure and fantasy',
  'Sci-fi',
  'Superhero',
  'Horror and fun scary',
  'Crime',
  'War',
  'Comedy',
  'Musicals and music',
  'Animation and family',
  'Drama',
  'Documentaries',
  'Stand-up, specials, and TV',
];

export const KINDS = ['miniseries', 'tv', 'collection']; // no kind: a movie
export const VERDICTS = ['again', 'not', 'unsorted'];

// Each field's keys, in the order the file is written.
const SHAPE = {
  title: null,
  year: null,
  kind: null,
  note: null,
  watch: ['why', 'rewatch'],
  seen: ['verdict', 'genre', 'comment'],
  favorite: ['rank', 'text'],
  party: ['text'],
  kate: ['group', 'text', 'watched'],
  streaming: ['checked', 'where', 'detail', 'fix'],
};
const LIST_FIELDS = ['watch', 'seen', 'favorite', 'party', 'kate', 'note'];
export const WHERE = ['mine', 'elsewhere', 'rent', 'upcoming', 'recent', 'none'];

// A film Sam has seen: on Movies I've Seen, a favorite, a party pick, one with its own note, one
// he wants to rewatch, or one to share with Kate.
export const isSeen = (f) => Boolean(f.seen || f.favorite || f.party || f.note || f.watch?.rewatch || f.kate?.group === 'share');

// The entry for a title (and year, if given): { entry, index, ambiguous }. Without a year, or when
// the only entry with that title has no year, the title alone decides; two entries with the title
// and no year to tell them apart are ambiguous.
export function findFilm(films, title, year) {
  const index = (f) => films.indexOf(f);
  if (year) {
    const exact = films.find((f) => filmKey(f.title, f.year) === filmKey(title, year));
    if (exact) return { entry: exact, index: index(exact) };
  }
  const same = films.filter((f) => filmKey(f.title) === filmKey(title));
  const candidates = year ? same.filter((f) => !f.year) : same;
  if (candidates.length > 1 || (!year && same.length > 1)) return { ambiguous: same };
  return candidates[0] ? { entry: candidates[0], index: index(candidates[0]) } : {};
}

// One key per film, for finding an entry and spotting duplicates: case, punctuation, apostrophes
// (dropped, as file names drop them), and & vs and don't count.
export const filmKey = (title, year) =>
  `${String(title ?? '').toLowerCase().replaceAll('&', ' and ').replace(/['’‘ʼ`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}|${year ?? ''}`;

// The entry with its keys in the file's order, so writing the file is canonical.
export function orderEntry(entry) {
  const out = {};
  for (const [key, sub] of Object.entries(SHAPE)) {
    if (entry[key] === undefined) continue;
    if (!sub || typeof entry[key] !== 'object') out[key] = entry[key];
    else out[key] = Object.fromEntries(sub.filter((k) => entry[key][k] !== undefined).map((k) => [k, entry[key][k]]));
  }
  for (const key of Object.keys(entry)) if (!(key in SHAPE)) out[key] = entry[key];
  return out;
}

// The file's text for a list of entries. yaml is js-yaml, passed in so this module has no imports.
export const dumpFilms = (yaml, films) =>
  films.length ? yaml.dump(films.map(orderEntry), { schema: yaml.FAILSAFE_SCHEMA, lineWidth: -1, noRefs: true }) : '[]\n';

export const loadFilmsText = (yaml, text) => yaml.load(text, { schema: yaml.FAILSAFE_SCHEMA }) ?? [];

// Problems with the entries, as strings. noteTitles maps a note id to its title, for `note` fields.
// structural leaves out the consistency rules (duplicates, ranks, note titles, entries on no list),
// which notes check reports: the site build fails only on shape errors (unknown fields, bad values),
// and a failed build leaves the last deploy live.
export function filmProblems(films, noteTitles = null, { structural = false } = {}) {
  if (!Array.isArray(films)) return ['should be a list of entries'];
  const problems = [];
  const keys = new Map();
  const ranks = new Map();
  films.forEach((f, i) => {
    const where = `entry ${i + 1}${f && typeof f.title === 'string' ? ` (${f.title})` : ''}`;
    const add = (issue) => problems.push(`${where}: ${issue}`);
    if (!f || typeof f !== 'object' || Array.isArray(f)) return add('should be a mapping');
    if (typeof f.title !== 'string' || !f.title.trim()) add('has no title');
    for (const [key, value] of Object.entries(f)) {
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
    if (!structural && typeof f.title === 'string' && / \(\d{4}\)$/.test(f.title)) add('title ends with a year; move it to year');
    if (typeof f.year === 'string' && !/^\d{4}$/.test(f.year)) add(`year "${f.year}" should be four digits`);
    if (f.kind !== undefined && !KINDS.includes(f.kind)) add(`kind "${f.kind}" should be ${KINDS.join(', ')}, or left out for a movie`);
    if (f.watch?.rewatch !== undefined && f.watch.rewatch !== 'yes') add('watch.rewatch should be yes, or left out');
    if (f.watch && f.kind === 'collection') add("a film series can't be on the watch list; add its films");
    if (f.seen && !VERDICTS.includes(f.seen.verdict)) add(`seen.verdict should be ${VERDICTS.join(', ')}`);
    if (f.favorite) {
      if (!/^\d+$/.test(f.favorite.rank ?? '')) add('favorite.rank should be a number');
      else ranks.set(f.favorite.rank, [...(ranks.get(f.favorite.rank) ?? []), f.title]);
    }
    if (f.party && typeof f.party.text !== 'string') add("party needs text: '' when there's none");
    if (f.kate && !['new', 'share'].includes(f.kate.group)) add('kate.group should be new or share');
    if (f.kate?.watched !== undefined && f.kate.watched !== 'yes') add('kate.watched should be yes, or left out');
    if (f.streaming && !/^\d{4}-\d{2}-\d{2}$/.test(f.streaming.checked ?? '')) add('streaming.checked should be a date');
    if (f.streaming && !WHERE.includes(f.streaming.where)) add(`streaming.where should be ${WHERE.join(', ')}`);
    if (f.streaming && !f.watch && !structural) add("has streaming results but isn't on the watch list; remove streaming");
    if (!LIST_FIELDS.some((k) => f[k]) && !structural) add(`is on no list (${LIST_FIELDS.join(', ')})`);
    if (typeof f.note === 'string' && noteTitles && !structural) {
      const noteTitle = noteTitles.get(f.note);
      if (noteTitle === undefined) add(`note "${f.note}" isn't a note`);
      else {
        const m = noteTitle.match(/^(.*) \((\d{4})\)$/);
        if ((m?.[1] ?? noteTitle) !== f.title) add(`title should match its note's title, "${m?.[1] ?? noteTitle}"`);
        if (m && f.year !== m[2]) add(`year should be ${m[2]}, as in its note's title`);
      }
    }
    if (typeof f.title === 'string') {
      const key = filmKey(f.title, f.year);
      keys.set(key, [...(keys.get(key) ?? []), i + 1]);
    }
  });
  if (structural) return problems;
  for (const [key, entries] of keys) if (entries.length > 1) problems.push(`entries ${entries.join(', ')} are the same film (${key.replace('|', ', ').replace(/, $/, '')})`);
  // A film without a year can't be told apart from one with the same title.
  const byTitle = new Map();
  for (const f of films) if (typeof f?.title === 'string') byTitle.set(filmKey(f.title), [...(byTitle.get(filmKey(f.title)) ?? []), f]);
  for (const same of byTitle.values()) if (same.length > 1 && same.some((f) => !f.year)) problems.push(`"${same[0].title}" is listed ${same.length} times and not every entry has a year`);
  for (const [rank, titles] of ranks) if (titles.length > 1) problems.push(`favorite rank ${rank} is used by ${titles.join(', ')}`);
  return problems;
}

// --- generated lists ---------------------------------------------------------

export const escapeTitle = (s) => s.replace(/[\\*_[\]`]/g, '\\$&');
export const sortTitle = (s) => s.toLowerCase().replace(/^(the|a|an) /, '');

// The title as shown: a link to the film's note (with the note's title as text) or the plain title,
// italic where the list italicizes, with the year unless the note's title already ends in it.
function titleText(f, ctx, italic) {
  const noteTitle = f.note && ctx.noteTitles?.get(f.note);
  if (noteTitle !== undefined && noteTitle !== null) {
    const yearShown = / \(\d{4}\)$/.test(noteTitle);
    return `[${escapeTitle(noteTitle)}](${f.note}.md)${f.year && !yearShown ? ` (${f.year})` : ''}`;
  }
  const title = italic ? `*${escapeTitle(f.title)}*` : escapeTitle(f.title);
  return `${title}${f.year ? ` (${f.year})` : ''}`;
}

const withText = (line, text) => (text ? `${line}: ${text}` : line);
const withParens = (line, text) => (text ? `${line} (${text})` : line);

const byYear = (a, b) => (a.f.year ?? '9999').localeCompare(b.f.year ?? '9999') || a.i - b.i;
const alphabetical = (a, b) => sortTitle(a.f.title).localeCompare(sortTitle(b.f.title), 'en') || byYear(a, b);

function watchList(test) {
  return {
    filter: (f) => f.watch && test(f),
    line: (f, ctx) => withText(`- ${titleText(f, ctx, true)}`, f.watch.why),
  };
}

function seenList(verdict) {
  return {
    filter: (f) => f.seen?.verdict === verdict,
    // Grouped by genre, in the note's genre order; other genres after, then films with none.
    render(items, ctx) {
      const genres = [...GENRES, ...new Set(items.map(({ f }) => f.seen.genre ?? '').filter((g) => g && !GENRES.includes(g)))];
      const groups = [...genres, ''].map((g) => [g, items.filter(({ f }) => (f.seen.genre ?? '') === g).sort(byYear)]);
      return groups
        .filter(([, list]) => list.length)
        .map(([g, list]) => `### ${g || 'Other'}\n\n${list.map(({ f }) => withText(`- ${titleText(f, ctx, true)}`, f.seen.comment)).join('\n')}`)
        .join('\n\n');
    },
  };
}

function kateList(group) {
  return {
    filter: (f) => f.kate?.group === group,
    sort: alphabetical,
    line(f, ctx) {
      const title = titleText(f, ctx, true);
      return withText(`- ${f.kate.watched ? `~~${title}~~` : title}`, f.kate.text);
    },
  };
}

// "Where it streams": each watch-list film's last streaming check, by kind and then by where it
// streams, with films not checked yet at the end. A hand correction (streaming.fix) is said.
export const BUCKETS = [
  ['mine', 'On my TV'],
  ['elsewhere', 'Streaming, but not on my TV'],
  ['rent', 'Rent only'],
  ['upcoming', 'Coming soon'],
  ['recent', 'Out now, not streaming yet'],
  ['none', 'Nothing listed'],
];
const streamingList = {
  filter: (f) => f.watch,
  render(items) {
    const dates = items.map(({ f }) => f.streaming?.checked).filter(Boolean).sort();
    const when = !dates.length ? 'Not checked yet' : dates[0] === dates.at(-1) ? `Last checked ${dates[0]}` : `Checked between ${dates[0]} and ${dates.at(-1)}`;
    const out = [`${when}${dates.length ? ', from JustWatch via TMDB' : ''}. To refresh, run \`node scripts/check-streaming.mjs\` in the Terminal; it updates data/films.yaml.`];
    const kinds = [['Movies', (f) => !f.kind], ['TV shows and miniseries', (f) => f.kind]];
    for (const [heading, test] of kinds) {
      const group = items.filter(({ f }) => test(f));
      const sections = [...BUCKETS.map(([key, label]) => [label, group.filter(({ f }) => f.streaming?.where === key)]), ['Not checked yet', group.filter(({ f }) => !f.streaming)]];
      const shown = sections.filter(([, list]) => list.length);
      if (!shown.length) continue;
      out.push(`### ${heading}`);
      for (const [label, list] of shown) {
        const lines = list.map(({ f }) => {
          const s = f.streaming;
          const name = `${escapeTitle(f.title)}${f.year ? ` (${f.year})` : ''}`;
          return !s ? `- ${name}` : `- ${name}: ${s.detail ?? ''}${s.fix ? ` (corrected by hand: ${s.fix})` : ''}`;
        });
        out.push(`**${label}:**\n\n${lines.join('\n')}`);
      }
    }
    return out.join('\n\n');
  },
};

// Applies a check-streaming run to the file as it is now (re-read after the run, so edits made
// meanwhile stay): results are { title, year, where, detail } by the entry's own title and year.
// Entries no longer on the watch list are skipped; a hand correction keeps its where and detail.
export function mergeStreaming(films, results, checked) {
  let applied = 0;
  for (const r of results) {
    const f = films.find((x) => filmKey(x.title, x.year) === filmKey(r.title, r.year));
    if (!f?.watch) continue;
    const old = f.streaming ?? {};
    f.streaming = old.fix ? { ...old, checked } : { checked, where: r.where, detail: r.detail };
    applied++;
  }
  return applied;
}

export const LISTS = {
  'watch-streaming': streamingList,
  'watch-never-seen': watchList((f) => !f.kind && !f.watch.rewatch),
  'watch-rewatch': watchList((f) => !f.kind && f.watch.rewatch),
  'watch-miniseries': watchList((f) => f.kind === 'miniseries'),
  'watch-tv': watchList((f) => f.kind === 'tv'),
  'seen-again': seenList('again'),
  'seen-not': seenList('not'),
  'seen-unsorted': seenList('unsorted'),
  favorites: {
    filter: (f) => f.favorite,
    sort: (a, b) => Number(a.f.favorite.rank) - Number(b.f.favorite.rank) || a.i - b.i,
    // Numbered by position, so removing a film leaves no gap.
    render: (items, ctx) => items.map(({ f }, n) => withParens(`${n + 1}. ${titleText(f, ctx, false)}`, f.favorite.text)).join('\n'),
  },
  party: {
    filter: (f) => f.party,
    sort: alphabetical,
    line: (f, ctx) => withParens(`- ${titleText(f, ctx, false)}`, f.party.text),
  },
  'kate-new': kateList('new'),
  'kate-share': kateList('share'),
};

const MARKER = /^<!-- films: ([a-z-]+)\b.*-->[ \t]*$/;

// The list names a note's markers use.
export const filmMarkers = (body) =>
  body
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => line.match(MARKER)?.[1])
    .filter(Boolean);

// The Markdown for one list.
export function renderList(name, films, ctx = {}) {
  const list = LISTS[name];
  const items = films.map((f, i) => ({ f, i })).filter(({ f }) => list.filter(f));
  if (list.sort) items.sort(list.sort);
  if (list.render) return list.render(items, ctx);
  return items.map(({ f }) => list.line(f, ctx)).join('\n');
}

// The body with each known marker line replaced by its list. Unknown names are left as they are
// (check reports them, and the site build fails on them). ctx.noteTitles maps note ids to titles.
export function expandFilms(body, films, ctx = {}) {
  if (!body.includes('<!-- films:')) return body;
  return body
    .split('\n')
    .map((line) => {
      const name = line.replace(/\r$/, '').match(MARKER)?.[1];
      return name && LISTS[name] ? renderList(name, films, ctx) : line;
    })
    .join('\n');
}
