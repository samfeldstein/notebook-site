// Astro settings for the web version. Run it through build.mjs, which sets the notebook folder,
// the output folder, and the public demo switch in environment variables.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { PUBLIC, SITE_URL, ROOT, MAX_BYTES } from './src/lib/site.mjs';
import { plural, tagUrl } from './src/lib/format.mjs';
import { noteTags } from './src/lib/tags.mjs';

const xml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// After the pages are written: copy the attachments pages link to, write the demo's sitemap and
// caching rules, and say what was built. The pages' run of src/lib/notebook.mjs left its result
// on globalThis.
const notebook = {
  name: 'notebook',
  hooks: {
    'astro:build:done': ({ dir }) => {
      const nb = globalThis.__notebook;
      if (!nb) throw new Error('The notebook was never loaded; no pages were built from it.');
      const out = fileURLToPath(dir);
      for (const f of nb.attachments) {
        fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
        fs.copyFileSync(path.join(ROOT, f), path.join(out, f));
      }
      if (PUBLIC) {
        // In the old build's order: pages, then lists, tags, recipes, highlights, home, search.
        const urls = sitemapUrls(nb);
        fs.writeFileSync(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${xml(SITE_URL + u)}</loc></url>`).join('\n')}\n</urlset>\n`);
        // The demo's files are served straight from the folder, so _headers sets their caching.
        // The private version's Worker sets it instead (worker.js).
        fs.writeFileSync(path.join(out, '_headers'), '/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n/static/fonts/*\n  Cache-Control: public, max-age=31536000, immutable\n');
      }
      console.log(`Built ${plural(nb.notes.length, 'note')}, ${plural(nb.recipes.length, 'recipe')}, ${plural(nb.readwise.length, 'Readwise source')}, ${plural(nb.highlights.length, 'highlight')}, and ${plural(nb.attachments.size, 'attachment')} into ${path.relative(process.env.NOTEBOOK_CWD ?? process.cwd(), process.env.NOTEBOOK_OUT ?? out) || '.'}.`);
      if (nb.offline.size) console.log(`Linked but not published (Git ignores them or they're over ${MAX_BYTES / 1024 / 1024} MiB): ${[...nb.offline].sort().join(', ')}`);
    },
  },
};

// Every page's address, in the order the hand-written build listed them.
function sitemapUrls(nb) {
  const tags = noteTags(nb.notes).map((t) => tagUrl(t.key));
  return [...nb.pages.map((p) => p.url), '/notes/', '/tags/', ...tags, '/recipes/', '/readwise/', '/highlights/', '/', '/search/'];
}

export default defineConfig({
  site: SITE_URL,
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  // Without this, scripts and icons under 4 KB would be inlined into every page instead of
  // shipping once as hashed files the browser keeps.
  vite: { build: { assetsInlineLimit: 0 } },
  integrations: [notebook],
});
