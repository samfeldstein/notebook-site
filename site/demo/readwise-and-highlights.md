---
title: Readwise and Other Highlights
summary: "Two folders I don't write by hand: readwise/, synced from Readwise, and highlights/, written by any tool that saves passages as Markdown."
tags: [docs, highlights]
created: 2026-10-27
updated: 2026-10-28
---

Two folders hold highlights that tools write into the notebook. Notes link to them, but they're never edited by hand, since the next sync could overwrite the change.

## Readwise highlights

`readwise/` has one file per book or article, synced daily from Readwise. [The Readwise Highlights page](/readwise/) groups them by category, and each page lists its highlights as quotes. A line starting "Note:" is a note added to a highlight in Readwise, exported with it. See [Walden](readwise/walden.md) and [The Way to Wealth](readwise/the-way-to-wealth.md).

## Other highlights

`highlights/` has passages I've saved from articles, PDFs, and newsletters with a reading app of my own. Any tool can fill it: each file is one source, with the passages as quotes in the body. The site reads these front-matter keys:

| Key | What it does on the site |
|---|---|
| `title`, `summary` | The page heading and description, as for a note. |
| `author`, `category` | Shown under the title. |
| `feed` | The publication or collection it came from, shown under the title and in the list. |
| `source_url` | Linked as "Original". |
| `published` | The source's date, shown in the list on [the Other Highlights page](/highlights/), which runs newest first. |

See [Self-Reliance](highlights/self-reliance.md).
