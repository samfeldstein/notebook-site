// The Movies page's rows, one per entry in data/films.yaml, worked out at build time. Each row
// carries the strings its list item's data attributes hold (what lib/movies.mjs filters and sorts
// by in the browser) and what the item shows: a facts line, each fact with what Sam said for that
// list, and the longer notes (why it's on the watch list, the comment on Movies I've Seen).
import { BUCKETS, genresOf, isSeen, sortTitle } from '../../../scripts/lib/films.mjs';

const WHERE_LABELS = new Map(BUCKETS);
const SEEN_LABELS = { again: 'Seen: watch again', not: 'Seen: not again', unsorted: 'Seen: unsorted' };

// noteUrl(id) is a published note's address, or null; render(markdown) is inline HTML.
export function movieRows(films, { noteUrl, render }) {
  // Favorites are numbered by position, as the Favorite Movies note numbers them.
  const favorites = films.filter((f) => f.favorite).sort((a, b) => Number(a.favorite.rank) - Number(b.favorite.rank));
  const said = (text) => (text ? render(text) : '');
  return films.map((f, i) => {
    const views = ['all'];
    const facts = [];
    if (f.watch && !f.watch.rewatch) views.push('want'), facts.push({ label: 'Want to watch' });
    if (f.watch?.rewatch) views.push('rewatch'), facts.push({ label: 'Want to rewatch' });
    if (isSeen(f)) views.push('watched');
    if (f.seen) views.push(f.seen.verdict), facts.push({ label: SEEN_LABELS[f.seen.verdict] ?? 'Seen' });
    for (const label of genresOf(f)) facts.push({ label });
    if (f.favorite) views.push('favorite'), facts.push({ label: `Favorite #${favorites.indexOf(f) + 1}`, said: said(f.favorite.text) });
    if (f.party) views.push('party'), facts.push({ label: 'Watch party', said: said(f.party.text) });
    if (f.kate) views.push('kate'), facts.push({ label: `With Kate: ${f.kate.group === 'share' ? 'to share' : 'new to us both'}${f.kate.watched ? ', watched' : ''}`, said: said(f.kate.text) });
    // Streaming results count only for the watch list, as on the Watch List note.
    const s = f.watch && f.streaming;
    if (s) {
      // "Nothing listed" already says what its detail would ("nothing listed in the US").
      const detail = s.detail && s.where !== 'none' ? `: ${s.detail}` : '';
      // The check date is kept apart, so searching a year doesn't match every film checked that year.
      facts.push({ label: `${WHERE_LABELS.get(s.where) ?? s.where}${detail}`, checked: `(checked ${s.checked}${s.fix ? `; corrected by hand: ${s.fix}` : ''})` });
    }
    const notes = [
      f.watch?.why && { label: 'Watch list', html: render(f.watch.why) },
      f.seen?.comment && { label: 'Seen', html: render(f.seen.comment) },
    ].filter(Boolean);
    return {
      i: String(i),
      title: f.title,
      year: f.year ?? '',
      url: (f.note && noteUrl(f.note)) || '',
      views: views.join(' '),
      genres: genresOf(f).join('; '),
      decade: f.year ? `${f.year.slice(0, 3)}0` : '',
      mine: s?.where === 'mine' ? 'yes' : '',
      kind: f.kind ?? 'movie',
      sort: sortTitle(f.title),
      rank: f.favorite?.rank ?? '',
      facts,
      notes,
    };
  });
}
