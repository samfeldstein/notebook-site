import { loadNotebook } from '../lib/notebook.mjs';
import { searchEntries } from '../lib/search-index.mjs';

export function GET() {
  const { notes, recipes } = loadNotebook();
  return new Response(searchEntries([...notes, ...recipes]));
}
