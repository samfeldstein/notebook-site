import { loadNotebook } from '../lib/notebook.mjs';
import { searchEntries, watchlistEntry } from '../lib/search-index.mjs';

export function GET() {
  const { notes, recipes, films, noteTitles } = loadNotebook();
  return new Response(searchEntries([...(films.length ? [watchlistEntry(films, noteTitles)] : []), ...notes, ...recipes]));
}
