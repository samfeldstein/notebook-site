// One search index entry per page, for the search page's scoring (scripts/lib/score.mjs).
import { recipeFacts } from './format.mjs';

export const searchEntries = (pages) =>
  JSON.stringify(
    pages.map((p) => ({
      id: p.id,
      url: p.url,
      kind: p.kind,
      title: p.title,
      aliases: p.data.aliases,
      tags: p.data.tags,
      summary: p.kind === 'recipe' ? recipeFacts(p.data).join(' · ') : p.data.summary ?? '',
      body: p.body,
    })),
  );
