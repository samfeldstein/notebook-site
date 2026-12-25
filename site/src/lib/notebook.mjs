// Reads the notebook and renders every page's Markdown: the pages, the links between them, and
// the attachments they use. Only files Git tracks count, so the Git-ignored inboxes and exports
// never leave the Mac. The result is worked out once per build and kept on globalThis, because
// the pages and the build's last step (astro.config.mjs) each get their own copy of this module.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Marked } from 'marked';
import markedFootnote from 'marked-footnote';
import yaml from 'js-yaml';
import { parseNote } from '../../../scripts/lib/notes.mjs';
import { WATCHLIST_FILE, parseLinks, relativeTarget } from '../../../scripts/lib/links.mjs';
import { recipeMarkdown, recipeText, recipeTags, recipeLists } from '../../../scripts/lib/recipes.mjs';
import { BOOKS_FILE, LISTS as BOOK_LISTS, WHOLE_LIST, expandBooks, withoutWholeList, bookMarkers, bookProblems, loadBooksText } from '../../../scripts/lib/books.mjs';
import { FILMS_FILE, LISTS, WATCHLIST, expandFilms, filmMarkers, filmProblems, loadFilmsText } from '../../../scripts/lib/films.mjs';
import { bookRows } from './book-rows.mjs';
import { movieRows } from './movie-rows.mjs';
import { ROOT, MAX_BYTES, RESERVED } from './site.mjs';
import { schemas } from './schemas.mjs';

// --- files -------------------------------------------------------------------

// Tracked files, so a local build matches Cloudflare's, which builds from a clone of the repo.
// Without Git (or outside a repo), every file except dot folders, node_modules, and site/ counts.
function trackedFiles() {
  try {
    return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\0')
      .filter((f) => f && fs.existsSync(path.join(ROOT, f)));
  } catch {
    const walk = (dir) =>
      fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
        if (e.name.startsWith('.') || e.name === 'node_modules' || (dir === '' && e.name === 'site')) return [];
        const rel = path.posix.join(dir, e.name);
        return e.isDirectory() ? walk(rel) : [rel];
      });
    return walk('');
  }
}

// Which section a Markdown file belongs to, or null if it isn't a page.
function kindOf(file) {
  const parts = file.split('/');
  if (parts.at(-1) === 'CLAUDE.md' || !file.endsWith('.md')) return null;
  if (parts.length === 1 || (parts.length === 2 && parts[0] === 'daily')) return 'note';
  if (parts.length === 3 && parts[0] === 'recipes') return 'recipe';
  if (parts.length === 2 && parts[0] === 'readwise') return 'readwise';
  if (parts.length === 2 && parts[0] === 'highlights') return 'highlight';
  return null;
}

export const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
const pageUrl = (id) => `/${encodePath(id)}/`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
// A heading's id, from its rendered HTML: tags dropped and entities decoded first, so "Q &amp; A" gives "q-a".
const slug = (s) => unesc(s.replace(/<[^>]*>/g, '')).toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');

// Astro writes a page or tag whose path has one of these to a different folder than its link
// points to, so they fail the build instead.
const UNSAFE = /[%#?]/;

// A failed check stops the build with the files to fix.
function fail(message, pages) {
  throw new Error(`${message}: ${pages.map((p) => p.file).join(', ')}`);
}

// A recipe's front matter is full YAML (lists of ingredients and steps), read the way `notes.mjs
// check` reads it: FAILSAFE_SCHEMA keeps every value a string, as parseNote does for notes.
function parseRecipe(file, text) {
  text = text.replaceAll('\r\n', '\n');
  const end = text.startsWith('---\n') ? text.indexOf('\n---', 4) : -1;
  if (end === -1) return { data: { tags: [], aliases: [] }, body: text };
  let data;
  try {
    data = yaml.load(text.slice(4, end), { schema: yaml.FAILSAFE_SCHEMA }) ?? {};
  } catch (err) {
    throw new Error(`${file}: front matter isn't valid YAML: ${err.reason ?? err.message}`);
  }
  const bodyStart = text.indexOf('\n', end + 1);
  return { data, body: bodyStart === -1 ? '' : text.slice(bodyStart + 1) };
}

// --- reading and rendering -------------------------------------------------

function load() {
  if (!ROOT) throw new Error('NOTEBOOK_ROOT is not set; build with node build.mjs');
  const files = trackedFiles();
  const tracked = new Set(files);

  const pages = new Map(); // file -> page
  for (const file of files) {
    const kind = kindOf(file);
    if (!kind) continue;
    const id = file.slice(0, -3);
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const parsed = kind === 'recipe' ? parseRecipe(file, text) : parseNote(text);
    // parseNote reads `key:` with nothing after it as an empty list, and YAML as null; for any key
    // but the two lists, that means no value.
    const raw = Object.fromEntries(Object.entries(parsed.data).filter(([k, v]) => v !== null && (['tags', 'aliases'].includes(k) || !(Array.isArray(v) && !v.length))));
    raw.title ||= path.posix.basename(id);
    const result = schemas[kind].safeParse(raw);
    if (!result.success) {
      const issue = result.error.issues[0];
      throw new Error(issue.path.length ? `${file}: front matter field "${issue.path.join('.')}" ${issue.message}` : `${file}: ${issue.message}`);
    }
    if (kind === 'recipe') result.data.tags = recipeTags(result.data);
    const page = { file, id, kind, url: pageUrl(id), data: result.data, body: parsed.body, markdown: parsed.body, title: result.data.title };
    // A recipe renders as one document made from its front matter and body; search sees the same text
    // as the notes CLI.
    if (kind === 'recipe') Object.assign(page, { markdown: recipeMarkdown(result.data, parsed.body), body: recipeText(text) + parsed.body, lists: recipeLists(text) });
    pages.set(file, page);
  }

  // The movie data, which counts only when Git tracks it, like every other file. It feeds the
  // list notes' markers and the Watchlist page.
  let films = [];
  if (tracked.has(FILMS_FILE)) {
    try {
      films = loadFilmsText(yaml, fs.readFileSync(path.join(ROOT, FILMS_FILE), 'utf8'));
    } catch (err) {
      throw new Error(`${FILMS_FILE}: isn't valid YAML: ${err.reason ?? err.message}`);
    }
    // Only problems that break the lists stop the build; notes check reports the rest.
    const problems = filmProblems(films, null, { structural: true });
    if (problems.length) throw new Error(`${FILMS_FILE}: ${problems.slice(0, 5).join('; ')}`);
  }
  const noteTitles = new Map([...pages.values()].filter((p) => p.kind === 'note').map((p) => [p.id, p.title]));
  const listPages = [...pages.values()].filter((p) => p.kind === 'note' && filmMarkers(p.body).length);
  if (listPages.length) {
    // Lists that would build empty fail instead, since an empty list looks real on the phone.
    if (!tracked.has(FILMS_FILE)) fail(`${FILMS_FILE} isn't tracked, so these notes' movie lists would be empty; commit it`, listPages);
    for (const page of listPages) {
      const unknown = filmMarkers(page.body).filter((name) => !LISTS[name]);
      if (unknown.length) throw new Error(`${page.file}: unknown movie list "${unknown[0]}" in a films marker`);
      page.body = page.markdown = expandFilms(page.body, films, { noteTitles });
    }
  }

  // The reading list's data, the same way: tracked or nothing, and only shape errors stop the build.
  const bookPages = [...pages.values()].filter((p) => p.kind === 'note' && bookMarkers(p.body).length);
  if (bookPages.length) {
    if (!tracked.has(BOOKS_FILE)) fail(`${BOOKS_FILE} isn't tracked, so these notes' reading lists would be empty; commit it`, bookPages);
    let books;
    try {
      books = loadBooksText(yaml, fs.readFileSync(path.join(ROOT, BOOKS_FILE), 'utf8'));
    } catch (err) {
      throw new Error(`${BOOKS_FILE}: isn't valid YAML: ${err.reason ?? err.message}`);
    }
    const problems = bookProblems(books, { structural: true });
    if (problems.length) throw new Error(`${BOOKS_FILE}: ${problems.slice(0, 5).join('; ')}`);
    for (const page of bookPages) {
      const unknown = bookMarkers(page.body).filter((name) => !BOOK_LISTS[name]);
      if (unknown.length) throw new Error(`${page.file}: unknown reading list "${unknown[0]}" in a books marker`);
      // Reading List's whole list shows as rows with filters, after the note's own text. Search still
      // reads the list as text.
      if (bookMarkers(page.body).includes(WHOLE_LIST)) page.books = books;
      page.markdown = expandBooks(withoutWholeList(page.body), books);
      page.body = expandBooks(page.body, books);
    }
  }

  const all = [...pages.values()];
  const unsafe = all.filter((p) => UNSAFE.test(p.id));
  if (unsafe.length) fail('These file names have a %, #, or ?, which the site can’t serve; rename them', unsafe);
  const collisions = all.filter((p) => p.kind === 'note' && RESERVED.includes(p.id));
  if (collisions.length) fail("These notes collide with the site's own pages; rename them", collisions);
  // A tag becomes a folder under tags/ (a pattern tag like idea/emergence, a nested one), so a part
  // that is only dots, or a backslash, could write outside it.
  const badTags = all.filter((p) => p.kind === 'note' && p.data.tags.some((t) => t.includes('\\') || UNSAFE.test(t) || t.split('/').some((part) => /^\.*$/.test(part))));
  if (badTags.length) fail('These notes have a tag with an empty or dots-only part, a backslash, or a %, #, or ?; fix the tag', badTags);

  // Wikilinks name a note or file anywhere in the notebook, by file name.
  const byName = new Map();
  for (const f of files) {
    const name = path.posix.basename(f).toLowerCase();
    for (const key of new Set([name, name.replace(/\.md$/, '')])) byName.set(key, byName.has(key) ? null : f);
  }

  function wikiToMarkdown(file, body) {
    const wikis = parseLinks(body).filter((l) => l.kind === 'wiki');
    for (const l of wikis.reverse()) {
      const name = path.posix.basename(l.target).toLowerCase();
      const target = byName.get(name) ?? byName.get(name.replace(/\.md$/, ''));
      const text = (l.text ?? l.target).replace(/[[\]]/g, '');
      const md = target ? `${l.embed ? '!' : ''}[${text}](${relativeTarget(file, target)}${l.anchor})` : text;
      body = body.slice(0, l.index) + md + body.slice(l.index + l.raw.length);
    }
    return body;
  }

  // Rendering state for the page being rendered. Link targets resolve relative to its file.
  let current = null;
  const backlinks = new Map(); // file -> Set of files linking to it
  const attachments = new Set();
  const offline = new Set();

  function resolveHref(href) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return { href };
    // The site's own pages, like /tags/ or /search/?q=word, pass through as they are.
    if (RESERVED.includes(href.match(/^\/([^/?#]+)\//)?.[1])) return { href };
    const hash = href.indexOf('#');
    const anchor = hash === -1 ? '' : href.slice(hash);
    let target = hash === -1 ? href : href.slice(0, hash);
    try {
      target = decodeURI(target);
    } catch {}
    // A leading slash means the notebook's root, not the linking file's folder.
    const p = target.startsWith('/') ? path.posix.normalize(target.slice(1)) : path.posix.normalize(path.posix.join(path.posix.dirname(current.file), target));
    const page = pages.get(p) ?? pages.get(`${p}.md`);
    if (page) {
      if (page.file !== current.file && !current.noBacklinks) (backlinks.get(page.file) ?? backlinks.set(page.file, new Set()).get(page.file)).add(current.file);
      return { href: page.url + anchor };
    }
    if (tracked.has(p) && fs.statSync(path.join(ROOT, p)).size <= MAX_BYTES) {
      attachments.add(p);
      return { href: `/${encodePath(p)}${anchor}` };
    }
    // A note not written yet, or a file Git ignores or that is too big to host.
    if (!p.endsWith('.md') && path.posix.extname(p)) offline.add(p);
    return { missing: p.endsWith('.md') || !path.posix.extname(p) ? 'Not written yet' : 'Not published' };
  }

  const walkTokens = (token) => {
    if (token.type === 'link' || token.type === 'image') Object.assign(token, resolveHref(token.href));
  };
  // Links, images, and raw HTML render the same in pages and in film text (the Watchlist page).
  const shared = {
    link(token) {
      const text = this.parser.parseInline(token.tokens);
      if (token.missing) return `<span class="missing" title="${token.missing}">${text}</span>`;
      const external = /^(?:https?:)?\/\//i.test(token.href);
      return `<a href="${esc(token.href)}"${token.title ? ` title="${esc(token.title)}"` : ''}${external ? ' rel="noreferrer"' : ''}>${text}</a>`;
    },
    image(token) {
      if (token.missing) return `<span class="missing" title="${token.missing}">${esc(token.text || 'Image')} (${token.missing.toLowerCase()})</span>`;
      if (/\.pdf$/i.test(token.href)) return `<a href="${esc(token.href)}">${esc(token.text || 'PDF')}</a>`;
      return `<img src="${esc(token.href)}" alt="${esc(token.text)}" loading="lazy">`;
    },
    // Raw HTML in a note is almost always an example that lost its code formatting, so it shows as text.
    html(token) {
      return esc(token.text);
    },
  };
  const marked = new Marked(markedFootnote(), {
    gfm: true,
    walkTokens,
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const base = slug(html) || 'section';
        let id = base;
        for (let n = 2; current.ids.has(id); n++) id = `${base}-${n}`;
        current.ids.add(id);
        if (depth <= 3) current.headings.push({ depth, id, html: html.replace(/<[^>]*>/g, '') });
        return `<h${depth} id="${esc(id)}">${html}</h${depth}>\n`;
      },
      ...shared,
      // Tables scroll sideways inside a wrapper, so the table itself keeps its table semantics.
      table(token) {
        return `<div class="table-wrap">${this.constructor.prototype.table.call(this, token)}</div>\n`;
      },
      // A task item's box and first line sit in a label, which names the box and makes the whole
      // line a tap target. The box is disabled until src/scripts/ticks.js turns it on.
      listitem(item) {
        if (!item.task) return false;
        current.tasks = true;
        const [first, ...rest] = item.tokens;
        if (first.type === 'paragraph') return `<li class="task"><p><label>${this.parser.parseInline(first.tokens)}</label></p>\n${this.parser.parse(rest)}</li>\n`;
        const head = rest[0]?.type === 'text' ? [first, rest.shift()] : [first];
        return `<li class="task"><label>${this.parser.parseInline(head)}</label>${this.parser.parse(rest)}</li>\n`;
      },
      checkbox({ checked }) {
        return `<input autocomplete="off"${checked ? ' checked' : ''} disabled type="checkbox">`;
      },
    },
  });

  // What Sam wrote about a film or book renders as inline Markdown, on its own. This instance has no
  // footnote extension, whose inline tokenizer fails outside a whole document.
  const inline = new Marked({ gfm: true, walkTokens, renderer: shared });
  const render = (md) => inline.parseInline(md);

  for (const page of pages.values()) {
    current = { file: page.file, ids: new Set(), headings: [], tasks: false };
    page.html = marked.parse(wikiToMarkdown(page.file, page.markdown));
    if (page.books) page.bookRows = bookRows(page.books, { render });
    page.headings = current.headings;
    page.tasks = current.tasks;
  }

  // The watch list has no note, so the Watchlist page is what links from the reasons on it, and to a
  // film's own note, count as coming from.
  const watchlist = { file: WATCHLIST_FILE, title: WATCHLIST.title, url: '/watchlist/' };
  current = { file: watchlist.file, ids: new Set(), headings: [], tasks: false };
  for (const f of films.filter((x) => x.watch)) {
    if (f.watch.why) render(f.watch.why);
    if (f.note) resolveHref(`${f.note}.md`);
  }

  const byTitle = (a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' });
  for (const page of pages.values()) page.backlinks = [...(backlinks.get(page.file) ?? [])].map((f) => (f === watchlist.file ? watchlist : pages.get(f))).sort(byTitle);

  // The Watchlist page's rows, their links written as if from a root note, like the list notes', and
  // without backlinks: the list notes already link those pages, and the watch list is counted above.
  current = { file: watchlist.file, ids: new Set(), headings: [], tasks: false, noBacklinks: true };
  const movies = movieRows(films, {
    noteUrl: (id) => pages.get(`${id}.md`)?.url ?? null,
    render,
  });
  current = null;

  return {
    films,
    noteTitles,
    movies,
    pages: all,
    notes: all.filter((p) => p.kind === 'note').sort(byTitle),
    recipes: all.filter((p) => p.kind === 'recipe').sort(byTitle),
    readwise: all.filter((p) => p.kind === 'readwise').sort(byTitle),
    highlights: all.filter((p) => p.kind === 'highlight').sort((a, b) => String(b.data.published ?? '').localeCompare(String(a.data.published ?? ''))),
    attachments,
    offline,
    byTitle,
  };
}

export function loadNotebook() {
  return (globalThis.__notebook ??= load());
}
