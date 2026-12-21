// Small formatting helpers the pages share.
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Tags that differ only in case share one page, since their folders would collide on a Mac's disk.
export const tagUrl = (t) => `/tags/${t.toLowerCase().split('/').map(encodeURIComponent).join('/')}/`;

const duration = (m) => (m < 90 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`);
export const recipeFacts = (d) =>
  [d.total_minutes && duration(Number(d.total_minutes)), d.servings && `serves ${d.servings}`, d.effort && `${d.effort} effort`].filter(Boolean);

export const courseOf = (p) => p.id.split('/')[1];
export const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

// Which nav section each kind of page belongs to, and where Back goes with no history when that
// isn't the section's index.
export const sectionOf = { note: 'notes', recipe: 'recipes', readwise: 'notes', highlight: 'notes' };
export const upOf = { readwise: '/readwise/', highlight: '/highlights/' };

// A page's meta description: its summary, or a line from what it has.
export function describe(p) {
  const d = p.data;
  if (d.summary) return d.summary;
  if (p.kind === 'recipe') return [`A ${courseOf(p)} recipe`, ...recipeFacts(d)].join(' · ');
  if (p.kind === 'note') return `A note in the notebook: ${p.title}.`;
  return `Highlights from ${p.title}${d.author ? `, by ${d.author}` : ''}.`;
}
