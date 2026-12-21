---
title: Design Decisions
summary: "The choices behind the site and why: plain Markdown as the source of truth, Astro around plain files, static pages, and word search only."
tags: [docs, decisions]
created: 2026-10-27
updated: 2026-12-20
---

These are the choices behind the site, and why.

## The files are the source of truth

The notebook is a folder of Markdown files in Git. The site is a view of it, rebuilt on every push, and never edited directly. If the site disappeared tomorrow, nothing would be lost.

## Astro, with the notes as they are

The site is built with Astro, for its layouts, components, and front matter schemas. The notes stay plain Markdown files where they are: Astro reads them in place, and a small renderer keeps every link, heading, and footnote as the notebook writes it.

## Read here, work elsewhere

The site is read-only and static. Writing and organizing happen on my computer, where a command-line tool has the whole notebook. That keeps the site simple, free to host, and with nothing to break.

## Word search only

The site's search is word search, scored the same way as the command-line tool's. Search by meaning needs a language model, which would mean a server, a cost, and something to maintain, so it stays in the command-line tool on the one computer that has the model. On a phone, words are enough.