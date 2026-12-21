# Notebook Site

A read-only website for a notebook of plain Markdown files: notes with links and backlinks, tags, recipes with filters, saved highlights, and word search, in a design based on engineering computation paper.

Made by [Sam Feldstein](https://samfeldstein.xyz), to read a private notebook on a phone. **The live demo** is built from sample notes that double as the documentation, and it's the best place to read them: https://notebook-site.samfeldstein.workers.dev

Its selling points, from Astro around plain Markdown files to a login check that fails closed, are in [Welcome](site/demo/welcome.md).

## Shared, not supported

This is the code behind one person's notebook, published to read. It's MIT licensed, so copy or adapt anything. There's no support, pull requests aren't accepted, and it assumes that notebook's layout (recipes, Readwise, and other highlights).

This repository is a mirror. Work happens in the private notebook, and a GitHub Action copies the site's code and sample notes here on every push.

## Quick start

Needs Node 22.12 or later. The commands to build, test, and preview are in [Building and Deploying](site/demo/building-and-deploying.md#build-test-and-preview).

## What's where

| Path | What it is |
|---|---|
| `site/build.mjs` | Runs the build: Markdown in, static HTML out. |
| `site/astro.config.mjs` | Astro's settings, and the build's last step (attachments, the demo's sitemap). |
| `site/src/` | The Astro site: reading and rendering the notes (`lib/`), layouts, components, pages, the stylesheet, and the small scripts for search, filters, and contents. |
| `site/public/` | Files served as they are: the fonts. |
| `site/demo/` | The sample notes, which are also the docs. Links to the site's own pages (like `/search/`) only work on the demo. |
| `site/worker.js` | The private version's Cloudflare Worker, which checks the Cloudflare Access login token. |
| `site/test.mjs` | Tests for the build and the Worker. |
| `scripts/lib/` | Code shared with the notebook's command-line tool (not published): front matter, links, and search scoring. |
