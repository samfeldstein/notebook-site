// One search index entry per page, for the search page's scoring (scripts/lib/score.mjs).
import { WATCHLIST, expandFilms } from '../../../scripts/lib/films.mjs';
import { searchText } from '../../../scripts/lib/recipes.mjs';
import { recipeFacts } from './format.mjs';

// The Watchlist page, which has no note: found by its old names and by anything on the watch list.
export function watchlistEntry(films, noteTitles) {
  const { id, title, aliases, tags, summary, body } = WATCHLIST;
  return { id, url: '/watchlist/', kind: 'page', filters: true, title, body: expandFilms(body, films, { noteTitles }), data: { aliases: [...aliases, 'Movies'], tags, summary } };
}

export const searchEntries = (pages) =>
  JSON.stringify(
    pages.map((p) => ({
      id: p.id,
      url: p.url,
      kind: p.kind,
      filters: p.filters || Boolean(p.bookRows) || undefined, // its page shows part of its list at a time
      title: p.title,
      aliases: p.data.aliases,
      tags: p.data.tags,
      summary: p.kind === 'recipe' ? recipeFacts(p.data).join(' · ') : p.data.summary ?? '',
      body: p.kind === 'recipe' ? searchText(p.body, p.lists) : p.body,
    })),
  );
