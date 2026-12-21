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
import worker, { validAccessToken } from './worker.js';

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

test('notes and recipes get separate sections', () => {
  const s = site({
    tracked: {
      'how-to-learn.md': note('How to Learn'),
      'recipes/soups/zuppa.md': recipe('Zuppa Toscana', 'soups', ['sausage']),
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
  assert.match(recipes, /<option value="sausage">/);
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
  for (const p of ['voice-memos/memo', 'apple-notes/thing', 'secret']) assert.ok(!s.has(`${p}/index.html`), p);
  const index = fs.readFileSync(path.join(s.out, 'search-notes.json'), 'utf8');
  assert.doesNotMatch(index, /Secret|Memo/);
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
  assert.match(fs.readFileSync(path.join(s.out, script), 'utf8'), /["']alias["']/, 'the shared scoring (scripts/lib/score.mjs) is bundled with it');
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
  assert.match(s.page('welcome'), /class="site-foot"><p>Made by <a href="https:\/\/samfeldstein\.xyz">Sam Feldstein<\/a>.*github\.com/);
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
function ticksPage(items, { url = '/hiking/', stored, storage = 'ok', bar = true, epoch } = {}) {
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
    bar: bar ? { hidden: true, querySelector: () => button, dataset: epoch ? { epoch } : {} } : null,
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

test('ticks.js drops ticks saved before the note was last cleared (a new shopping trip)', () => {
  const page = ticksPage([['Milk'], ['Eggs']], { url: '/grocery-list/', epoch: '2026-12-21T10:00:00' });
  page.boxes[0].tap();
  assert.deepEqual(page.saved(), { Milk: true, '@cleared': '2026-12-21T10:00:00' });
  const same = ticksPage([['Milk'], ['Eggs']], { url: '/grocery-list/', epoch: '2026-12-21T10:00:00', stored: page.saved() });
  assert.equal(same.boxes[0].checked, true, 'the same trip keeps its ticks');
  const next = ticksPage([['Milk'], ['Eggs']], { url: '/grocery-list/', epoch: '2026-12-28T09:00:00', stored: page.saved() });
  assert.equal(next.boxes[0].checked, false, 'milk added again for the next trip starts unticked');
  assert.equal(next.saved(), undefined, 'and the old record is removed');
  const old = ticksPage([['Milk']], { url: '/grocery-list/', epoch: '2026-12-28T09:00:00', stored: { Milk: true } });
  assert.equal(old.boxes[0].checked, false, 'ticks saved before the note had a cleared date are dropped too');
  const plain = ticksPage([['Hat']], { stored: { Hat: true } });
  assert.equal(plain.boxes[0].checked, true, 'notes without a cleared date work as before');
});

test('the Grocery List note gets an offline copy and a trip stamp; the recipes index links it', () => {
  const s = site({
    tracked: {
      'grocery-list.md': note('Grocery List', { body: '## To buy\n\n- [ ] Milk\n' }).replace('updated: 2026-01-01\n', 'updated: 2026-01-01\ncleared: 2026-12-21T10:00:00\n'),
      'hiking.md': note('Hiking', { body: '- [ ] Hat\n' }),
      'recipes/entrees/rice.md': recipe('Rice', 'entrees'),
    },
  });
  assert.equal(s.code, 0, s.output);
  assert.ok(s.has('grocery-list/sw.js'), 'the worker is published at the note\'s address');
  const sw = fs.readFileSync(path.join(s.out, 'grocery-list/sw.js'), 'utf8');
  assert.match(sw, /const PAGE = '\/grocery-list\/';/, 'the worker serves the note it sits beside');
  const page = s.page('grocery-list');
  assert.match(page, /class="ticks" data-epoch="2026-12-21T10:00:00"/);
  const scripts = (html) => [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts(page).length > scripts(s.page('hiking')).length, 'only the grocery note registers the worker');
  assert.doesNotMatch(s.page('hiking'), /data-epoch/);
  assert.match(s.page('recipes'), /href="\/grocery-list\/"/);
  s.cleanup();
});

test('phone list: add, tick, remove, staples, and copy text for Claude', async () => {
  const pl = await import('./src/lib/phone-list.mjs');
  let s = pl.empty();
  s = pl.add(s, '  oat   milk ');
  s = pl.add(s, 'Oat milk');
  assert.deepEqual(s.items.map((i) => i.text), ['Oat milk'], 'tidied, and the same item twice is one');
  s = pl.add(s, 'eggs');
  s = pl.setDone(s, 'Eggs', true);
  assert.equal(s.items.find((i) => i.text === 'Eggs').done, true);
  assert.equal(pl.has(s, 'oat MILK'), true);
  s = pl.remove(s, 'Oat milk');
  assert.equal(pl.has(s, 'Oat milk'), false);
  s = pl.add(s, '');
  assert.equal(s.items.length, 1, 'blank adds nothing');
  s = pl.add(s, 'Coffee');
  assert.equal(pl.copyText(s), 'Add to my grocery list: Coffee.', 'items ticked as bought are not copied');
  assert.equal(pl.copyText(pl.empty()), '');
  assert.deepEqual(pl.parse('{"items":[{"text":"Milk","done":false},{"bad":1}]}').items, [{ text: 'Milk', done: false }], 'bad saved entries are skipped');
  assert.deepEqual(pl.parse('not json'), pl.empty());
});
