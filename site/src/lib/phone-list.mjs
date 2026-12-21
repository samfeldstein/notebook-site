// The Grocery List page's own items: things Sam adds on the phone (typed, or a staple tapped)
// when Claude isn't there to add them to the note. They stay on that phone. Pure functions over
// { items: [{ text, done }] }, used by scripts/grocery.js and tested in site/test.mjs.

export const empty = () => ({ items: [] });

// Trimmed, single spaces, first letter capitalized, as the old Grocery List artifact did.
const tidy = (text) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export const has = (state, text) => state.items.some((i) => same(i.text, tidy(text)));
export function add(state, text) {
  const t = tidy(text);
  if (!t || has(state, t)) return state;
  return { items: [...state.items, { text: t, done: false }] };
}
export const remove = (state, text) => ({ items: state.items.filter((i) => !same(i.text, tidy(text))) });
export const setDone = (state, text, done) => ({ items: state.items.map((i) => (same(i.text, tidy(text)) ? { ...i, done } : i)) });

// What Sam pastes to Claude so the items go into the note: the ones not yet ticked as bought.
export const copyText = (state) => {
  const left = state.items.filter((i) => !i.done);
  return left.length ? `Add to my grocery list: ${left.map((i) => i.text).join(', ')}.` : '';
};

// A saved value, keeping only well-formed items.
export function parse(raw) {
  try {
    const v = JSON.parse(raw);
    const items = Array.isArray(v?.items) ? v.items.filter((i) => typeof i?.text === 'string' && i.text.trim()).map((i) => ({ text: i.text, done: i.done === true })) : [];
    return { items };
  } catch {
    return empty();
  }
}
