// Tags on the notes, keyed by lowercase tag, each named with the spelling most notes use.
// Recipes have their own filters, so tags cover notes only.
export function noteTags(notes) {
  const tagged = new Map();
  const spellings = new Map();
  for (const p of notes) {
    for (const t of new Set(p.data.tags.map((t) => t.toLowerCase()))) (tagged.get(t) ?? tagged.set(t, []).get(t)).push(p);
    for (const t of p.data.tags) {
      const counts = spellings.get(t.toLowerCase()) ?? spellings.set(t.toLowerCase(), new Map()).get(t.toLowerCase());
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  return [...tagged.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((key) => ({ key, name: [...spellings.get(key)].sort((a, b) => b[1] - a[1])[0][0], notes: tagged.get(key) }));
}
