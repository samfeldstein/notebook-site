# Notebook Site

A read-only website for a notebook of plain Markdown files: notes with links and backlinks, tags, recipes with filters, saved highlights, and word search, in a design based on engineering computation paper.

![The demo's Welcome note on a desktop browser, beside a recipe on a phone](screenshot.png)

Made by [Sam Feldstein](https://samfeldstein.com), to read a private notebook on a phone. **The live demo** is built from sample notes that double as the documentation, and it's the best place to read them: https://notebook-site.samfeldstein.workers.dev

Its selling points, from Astro around plain Markdown files to a login check that fails closed, are in [Welcome](site/demo/welcome.md).

## Shared, not supported

This is the code behind one person's notebook, published to read. It's MIT licensed, so copy or adapt anything. There's no support, pull requests aren't accepted, and it's written around that notebook's layout. Most of the layout is optional, though: see [What a notebook needs](#what-a-notebook-needs).

This repository is a mirror. Work happens in the private notebook, and a GitHub Action copies the site's code and sample notes here on every push.

## Quick start

Needs Node 22.23.4 or later. The commands to build, test, and preview are in [Building and Deploying](site/demo/building-and-deploying.md#build-test-and-preview).

## What a notebook needs

Nothing is required. Every path below is optional (even an empty folder builds), and a folder of plain Markdown files with no front matter makes a working site:

| Path | What it becomes | If it's absent |
|---|---|---|
| `*.md` and `daily/*.md` | Notes. Front matter is optional; a note without a `title` takes its file name. | The site still builds, with every section empty. |
| `recipes/<course>/*.md` | Recipes, grouped by course folder. Each needs ingredients and steps in its front matter (see [Recipe Format](site/demo/recipe-format.md)) unless it's tagged `placeholder`. | The Recipes page builds with 0 recipes. |
| `readwise/*.md` | Readwise Highlights, one page per source. | That page builds empty. |
| `highlights/*.md` | Other Highlights, one page per source. | That page builds empty. |
| `data/films.yaml`, `data/books.yaml` | The private notebook's movie and reading lists, filled into notes with `<!-- films: … -->` and `<!-- books: … -->` markers. The Watchlist tab appears only when `films.yaml` has entries, and a note with a `<!-- books: all -->` marker shows the reading list with filters. | Nothing breaks, unless a note has a marker: then the build stops rather than show an empty list. |

Empty sections keep their pages and their links on the home page (showing "0 recipes", say). To hide them, see the next section.

Only files Git tracks are published. Outside a Git repository, every file counts except dot folders, `node_modules/`, and `site/`.

## Adapting it to another notebook

`--root=<folder>` points the build at another notebook (see [Building and Deploying](site/demo/building-and-deploying.md#build-test-and-preview)). Anything beyond that is a change to the code, since the layout is written into it rather than set in a config file. Where to look:

- **Which folders are which sections:** `kindOf()` in `site/src/lib/notebook.mjs`. Files it doesn't recognize are skipped.
- **Front matter:** `site/src/lib/schemas.mjs` lists the fields each kind of page accepts. Extra fields are allowed; a field of the wrong shape stops the build with the file and the field.
- **Names and settings:** `site/src/lib/site.mjs` has the highlight sections' names, the recipe courses in the order they're listed, the paths reserved for the site's own pages, and the public demo's address, author, and repository link (change those before you deploy your own).
- **Sections:** each section's list page is in `site/src/pages/<section>/`, and every single page (note, recipe, or highlight) renders from `site/src/pages/[...page].astro`. The home page's section links are in `site/src/pages/index.astro`, and the header tabs in `site/src/layouts/Base.astro`. To drop a section, delete its folder in `pages/`, then search `site/src/` for its path (like `/readwise/`) and remove the links to it.
- **The look:** one stylesheet, `site/src/styles/site.css`, described in [The Design](site/demo/the-design.md).

Then run the tests (`npm test` in `site/`). They're written for this layout, so changing the layout means changing them too.

## What's where

| Path | What it is |
|---|---|
| `site/build.mjs` | Runs the build: Markdown in, static HTML out. |
| `site/astro.config.mjs` | Astro's settings, and the build's last step (attachments, the demo's sitemap). |
| `site/src/` | The Astro site: reading and rendering the notes (`lib/`), layouts, components, pages, the stylesheet, and the small scripts for search, filters, and contents. |
| `site/public/` | Files served as they are: the fonts. |
| `site/demo/` | The sample notes, which are also the docs. Links to the site's own pages (like `/search/`) only work on the demo. |
| `site/wrangler.jsonc` | Cloudflare settings for the private version: every request runs through `worker.js`, and its Access settings are blank in this copy, so it turns everyone away until you fill them in. |
| `site/wrangler.public.jsonc` | Cloudflare settings for the public demo: static files only, no Worker and no login. |
| `site/worker.js` | The private version's Cloudflare Worker, which checks the Cloudflare Access login token. |
| `site/test.mjs` | Tests for the build and the Worker. |
| `scripts/lib/` | Code shared with the notebook's command-line tool (not published): front matter, links, and search scoring. |
