// Reading List's rows, one per entry in data/books.yaml, worked out at build time, in the same form
// as movie-rows.mjs's: the strings the filters use (lib/entries.mjs), a facts line, and longer notes.
import { genresOf, sortTitle } from '../../../scripts/lib/films.mjs';
import { LISTS, editionsOf } from '../../../scripts/lib/books.mjs';

const KIND_LABELS = { story: 'Short story', series: 'Series' };

// render(markdown) is inline HTML. Rows run in the note's order: to read, to reread, then read,
// newest first. A book on two lists, read and to reread, is one row, placed with the ones to reread.
export function bookRows(books, { render }) {
  const inOrder = ['to-read', 'to-reread', 'read'].flatMap((name) => {
    const list = LISTS[name];
    const items = books.map((b, i) => ({ b, i })).filter(({ b }) => list.filter(b));
    return (list.sort ? items.sort(list.sort) : items).map(({ i }) => i);
  });
  return [...new Set(inOrder)].map((i) => {
    const b = books[i];
    const views = ['all'];
    const facts = [];
    if (b.want && b.want.reread !== 'yes') views.push('to-read'), facts.push({ label: 'To read' });
    if (b.want?.reread === 'yes') views.push('to-reread'), facts.push({ label: 'To reread' });
    // The date is kept apart, so searching a year doesn't match every book read that year.
    if (b.read) views.push('read'), facts.push({ label: 'Read', checked: b.read.date ?? '' });
    if (b.kind) facts.push({ label: KIND_LABELS[b.kind] ?? b.kind });
    for (const label of genresOf(b)) facts.push({ label });
    return {
      i: String(i),
      title: b.title,
      by: b.author ?? '',
      views: views.join(' '),
      genres: genresOf(b).join('; '),
      kind: b.kind ?? 'book',
      sort: sortTitle(b.title),
      facts,
      notes: [
        b.want?.why && { label: 'Why', html: render(b.want.why) },
        ...(b.want ? editionsOf(b) : []).map(({ label, text }) => ({ label, html: render(text), labeled: true })),
        b.read?.comment && { label: 'Read', html: render(b.read.comment) },
      ].filter(Boolean),
    };
  });
}
