import { loadNotebook } from '../lib/notebook.mjs';
import { searchEntries } from '../lib/search-index.mjs';

export function GET() {
  const { readwise, highlights } = loadNotebook();
  return new Response(searchEntries([...readwise, ...highlights]));
}
