// Recipes keep their ingredients, equipment, and steps in front matter (see recipes/CLAUDE.md):
//
//   ingredients:          a list of { qty, item, note } block maps, or, for a recipe in parts,
//     - qty: 1 tbsp       a map from each part's name to such a list
//       item: olive oil
//   equipment:            a list of strings
//     - Large pot
//   steps:                a list of Markdown literal blocks
//     - |-
//       Add **1 tbsp olive oil** …
//
// The three keys come last, in that order. Shared by the notes CLI and the site's build, so it has
// no imports: each side parses the YAML with its own copy of js-yaml (FAILSAFE_SCHEMA, so every
// value is a string, as parseNote gives).

export const RECIPE_KEYS = ['ingredients', 'equipment', 'steps'];
const HEADINGS = { ingredients: '## Ingredients', equipment: '## Equipment', steps: '## Instructions' };

// The front matter's lines, or [] if there is none.
function frontMatterLines(text) {
  text = text.replaceAll('\r\n', '\n');
  if (!text.startsWith('---\n')) return [];
  const end = text.indexOf('\n---', 4);
  return end === -1 ? [] : text.slice(4, end).split('\n');
}

// The three keys' lines, from the first of them to the end of the front matter.
function recipeLines(text) {
  const lines = frontMatterLines(text);
  const start = lines.findIndex((l) => new RegExp(`^(${RECIPE_KEYS.join('|')}):`).test(l));
  return start === -1 ? [] : lines.slice(start);
}

const unquote = (v) => (/^(["']).*\1$/.test(v) ? v.slice(1, -1) : v);

// The recipe's ingredients, equipment, and steps as plain Markdown-ish text, for the notes CLI to
// search and check like a note's body. It has the same headings the site renders, so section links
// to a recipe (#ingredients, #instructions, a part's name) check out the same way in both.
export function recipeText(text) {
  const out = [];
  let key = null;
  let heading = null; // written only once the key has a value, as the site renders an empty key as none
  for (const line of recipeLines(text)) {
    const top = line.match(/^([A-Za-z_]+):\s*$/);
    if (top) {
      key = top[1];
      heading = HEADINGS[key];
      continue;
    }
    // A line starting with # is a YAML comment, except inside a step, whose text check holds at four spaces.
    if (!HEADINGS[key] || (/^\s*#/.test(line) && (key !== 'steps' || /^ {0,3}#/.test(line)))) continue;
    if (heading && line.trim()) {
      out.push('', heading, '');
      heading = null;
    }
    const part = key === 'ingredients' && line.match(/^ {2}([^\s-][^:]*):\s*$/);
    if (part) {
      out.push('', `### ${unquote(part[1].trim())}`, '');
      continue;
    }
    const value = line.replace(/^\s*(- )?/, '').replace(/^(qty|item|note):\s*/, '').trim();
    if (!value || value === '|-' || value === '|') continue;
    out.push(unquote(value));
  }
  return out.length ? `${out.join('\n').trim()}\n\n` : '';
}

// The ingredients as parts: [{ name, items }], with name null for a recipe in one part.
export function ingredientGroups(ingredients) {
  if (!ingredients) return [];
  if (Array.isArray(ingredients)) return [{ name: null, items: ingredients }];
  return Object.entries(ingredients).map(([name, items]) => ({ name, items: items ?? [] }));
}

// "½ medium onion, chopped"
export const ingredientText = (i) => `${[i.qty, i.item].filter(Boolean).join(' ')}${i.note ? `, ${i.note}` : ''}`;

// The recipe as one Markdown document: Ingredients (with a subheading per part), Equipment, the
// steps as a numbered Instructions list, then the body (notes, variations, footnotes). The site
// renders it in one pass, so a footnote mark in a step pairs with its definition in the body.
export function recipeMarkdown(data, body) {
  const out = [];
  const groups = ingredientGroups(data.ingredients);
  if (groups.some((g) => g.items.length)) {
    out.push('## Ingredients', '');
    for (const g of groups) {
      if (g.name) out.push(`### ${g.name}`, '');
      out.push(...g.items.map((i) => `- ${ingredientText(i)}`), '');
    }
  }
  if (data.equipment?.length) out.push('## Equipment', '', ...data.equipment.map((e) => `- ${e}`), '');
  if (data.steps?.length) {
    out.push('## Instructions', '');
    // A step's later lines are indented by the width of its number ("10. " is four) to stay inside its list item.
    data.steps.forEach((s, n) => {
      const mark = `${n + 1}. `;
      out.push(mark + s.trim().replace(/\n/g, `\n${' '.repeat(mark.length)}`));
    });
    out.push('');
  }
  return `${out.join('\n')}\n${body}`;
}

// The categories with their own front matter field, each an inline list of these values only, so
// spellings can't drift. A recipe leaves out a field with nothing that fits. Add a new value here first.
export const FIELDS = {
  cuisine: ['indian', 'italian', 'jewish', 'mexican', 'thai'],
  season: ['spring', 'summer', 'fall', 'winter'],
  holiday: ['passover', 'thanksgiving', 'christmas'],
  diet: ['vegetarian', 'vegan'],
  method: ['no-bake', 'one-pot'],
};

// A recipe's tags with its fields' values after them, and vegetarian for a vegan one. The CLI and the
// site both read a recipe's tags this way, so --tag, the Recipes page's boxes, and tag links find them all.
export function recipeTags(data) {
  const values = Object.keys(FIELDS).flatMap((f) => data[f] ?? []);
  return [...new Set([...(data.tags ?? []), ...values, ...(values.includes('vegan') ? ['vegetarian'] : [])])];
}

const RECIPE_FRONT_MATTER = ['title', 'aliases', 'created', 'tags', ...Object.keys(FIELDS), 'total_minutes', 'servings', 'effort', 'source', ...RECIPE_KEYS];

// What's wrong with a recipe's fields: a value not in the list, a value left in tags, or a misspelled key.
// Only check runs this; the site doesn't, because a typo here shouldn't stop a build.
export function recipeFieldProblems(data) {
  const problems = Object.keys(data).filter((k) => !RECIPE_FRONT_MATTER.includes(k)).map((k) => `unknown front matter key "${k}"`);
  for (const [field, allowed] of Object.entries(FIELDS)) {
    if (field in data && (!Array.isArray(data[field]) || !data[field].length)) problems.push(`${field} should be a list, like ${field}: [${allowed[0]}], or left out`);
    for (const value of [data[field] ?? []].flat()) if (!allowed.includes(value)) problems.push(`${field} "${value}" isn't one of ${allowed.join(', ')}; to add it, put it in FIELDS in scripts/lib/recipes.mjs`);
    for (const tag of [data.tags ?? []].flat()) if (allowed.includes(tag)) problems.push(`"${tag}" goes in ${field}, not tags`);
  }
  return problems;
}

// What a recipe lists: every ingredient's item and every piece of equipment, without amounts or notes.
export function recipeLists(text) {
  const out = [];
  let key = null;
  for (const line of recipeLines(text)) {
    const top = line.match(/^([A-Za-z_]+):/);
    if (top) key = top[1];
    const value = key === 'ingredients' ? line.match(/^\s*(?:- )?item:\s*(.+)$/)?.[1] : key === 'equipment' ? line.match(/^\s*- (.+)$/)?.[1] : null;
    if (value) out.push(unquote(value.trim()));
  }
  return out;
}

// Kinds whose members are often listed by their own names.
const KINDS = {
  pasta: ['pasta', 'penne', 'rigatoni', 'spaghetti', 'linguine', 'fettuccine', 'macaroni', 'lasagna noodle', 'orzo'],
  cheese: ['cheese', 'cheddar', 'parmesan', 'mozzarella', 'monterey jack', 'havarti', 'fontina', 'feta', 'gruyere', 'provolone', 'ricotta'],
  chickpea: ['chickpea', 'garbanzo'],
  chocolate: ['chocolate', 'cocoa'],
};
// What an ingredient is made into that isn't the ingredient: chicken broth isn't chicken. Kept short on
// purpose: find prints what it matched, so a wrong match shows, but a recipe left out doesn't.
const MADE_INTO = ['broth', 'stock', 'bouillon', 'starch', 'syrup', 'pasta water'];

// Lowercase words with plain plurals made singular, so "Potatoes" and "potato" are the same.
const words = (t) =>
  t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/^leaves$/, 'leaf').replace(/oes$/, 'o').replace(/ies$/, 'y').replace(/([^s])s$/, '$1'));
const hasWords = (item, wanted) => wanted.every((w) => item.includes(w));

// The first thing in a recipe's lists that is the term, or null. Each of the term's words has to be
// there as a whole word, in any order, so "chicken thighs" finds "chicken breasts or thighs". A term
// can list alternatives with |, as in "penne|orzo".
export function findListed(lists, term) {
  const wanted = term.split('|').map(words).filter((t) => t.length);
  // "parmesan cheese" is often listed as just "Parmesan".
  const cheeses = KINDS.cheese.slice(1).map(words);
  const any = wanted.map((t) => (cheeses.some((c) => hasWords(t, c)) ? t.filter((w) => w !== 'cheese') : t)).flatMap((t) => KINDS[t.join(' ')]?.map(words) ?? [t]);
  return lists.find((entry) => {
    const item = words(entry);
    return any.some((t) => hasWords(item, t) && !MADE_INTO.some((m) => hasWords(item, m.split(' ')) && !hasWords(t, m.split(' '))));
  }) ?? null;
}

// A recipe's text for word search: its body, then the kinds its lists have that it never names, so
// "pasta" finds an orzo recipe. Only scoring uses this; the kinds aren't the recipe's own words.
export function searchText(body, lists) {
  const said = words(body);
  return [body, ...Object.keys(KINDS).filter((k) => !said.includes(k) && findListed(lists, k)).map((k) => (k === 'chickpea' ? 'chickpeas' : k))].join('\n');
}

// A value, or for a quoted one only what follows its closing quote, where a " #" starts a comment.
const afterQuotes = (v) => v.match(/^"(?:[^"\\]|\\.)*"(.*)$|^'(?:[^']|'')*'(.*)$/)?.slice(1).find((r) => r !== undefined) ?? v;

const hashProblem = (key, v) => `" #" in ${key} cuts the value short; ${/^["']/.test(v) ? 'remove the comment after the closing quote' : 'put the value in quotes'}`;

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// What's wrong with a recipe's parsed data, for any recipe that isn't a placeholder.
export function recipeProblems(data) {
  const problems = [];
  if (!Array.isArray(data.steps) || !data.steps.length) problems.push('no steps');
  else if (!data.steps.every(isText)) problems.push('a step is empty or not text');
  const groups = ingredientGroups(data.ingredients);
  const items = groups.flatMap((g) => (Array.isArray(g.items) ? g.items : [null]));
  if (data.ingredients !== undefined && !Array.isArray(data.ingredients) && (typeof data.ingredients !== 'object' || data.ingredients === null)) problems.push('ingredients should be a list, or a map of parts to lists');
  else if (!items.length) problems.push('no ingredients');
  for (const i of items) {
    if (!i || typeof i !== 'object' || Array.isArray(i)) problems.push('an ingredient should be a map with item, and qty and note if needed');
    else {
      if (!isText(i.item)) problems.push(`an ingredient has no item${i.qty ? ` (${i.qty})` : ''}`);
      const extra = Object.keys(i).filter((k) => !['qty', 'item', 'note'].includes(k));
      if (extra.length) problems.push(`an ingredient has a key other than qty, item, and note: ${extra.join(', ')}`);
      for (const k of ['qty', 'note']) if (k in i && !isText(i[k])) problems.push(`an ingredient's ${k} is empty or not text`);
    }
  }
  if (data.equipment != null && (!Array.isArray(data.equipment) || !data.equipment.every(isText))) problems.push('equipment should be a list of text');
  return [...new Set(problems)];
}

// Problems only the raw front matter shows: a " #" in a plain value above the recipe keys, keys out of order or not last, an ingredient written as
// a flow map ({ ... }, where a comma in a value splits it), a step that isn't a literal block (a
// quoted step breaks when rename writes \[ into it), and an ingredient or equipment value with a
// link, a footnote mark, or a " #" (YAML cuts a plain value there).
export function recipeRawProblems(text) {
  const problems = [];
  // Above the recipe keys, a plain value is cut at " #" by the site's YAML but not by the CLI's reader.
  const all = frontMatterLines(text);
  const first = all.findIndex((l) => new RegExp(`^(${RECIPE_KEYS.join('|')}):`).test(l));
  let above = null;
  for (const line of first === -1 ? all : all.slice(0, first)) {
    // A key's own value, or an item of the block list under it (aliases).
    const top = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (top) above = top[1];
    const value = top ? top[2] : line.match(/^\s+-\s+(.*)$/)?.[1];
    if (value === undefined) continue;
    // A quoted value is safe unless something follows its closing quote.
    if (/\s#/.test(afterQuotes(value))) problems.push(hashProblem(above, value));
  }
  const lines = recipeLines(text);
  const keys = lines.map((l) => l.match(/^([A-Za-z_]+):/)?.[1]).filter(Boolean);
  if (keys.some((k) => !RECIPE_KEYS.includes(k))) problems.push(`ingredients, equipment, and steps should come last in the front matter`);
  const order = keys.filter((k) => RECIPE_KEYS.includes(k));
  if (order.join() !== RECIPE_KEYS.filter((k) => order.includes(k)).join()) problems.push('the recipe keys should be in the order ingredients, equipment, steps');
  let key = null;
  for (const line of lines) {
    const top = line.match(/^([A-Za-z_]+):/);
    if (top) {
      key = top[1];
      if (/:\s*[[{]/.test(line)) problems.push(`${key} should be one item per line, not on one line`);
      continue;
    }
    if (key === 'steps') {
      // One layout only, "  - |-" with the text at four spaces, so recipeText can tell a step's text
      // (a "#2 pencil" line included) from a YAML comment without parsing.
      if (!line.trim() || /^ {0,3}#/.test(line)) continue;
      const item = line.match(/^( *)- (.*)$/);
      if (item && item[1].length < 4 && !/^\|-?\s*$/.test(item[2])) problems.push('a step should be a literal block: "- |-" with the step on the lines below');
      else if (item ? item[1] !== '  ' && item[1].length < 4 : !line.startsWith('    ')) problems.push('steps should be laid out as "  - |-" with each step\'s text indented four spaces');
      continue;
    }
    if (key === 'ingredients' || key === 'equipment') {
      if (/^\s*-\s*\{/.test(line)) problems.push(`an ${key === 'ingredients' ? 'ingredient' : 'equipment entry'} is written as a { } map; write each key on its own line`);
      const value = line.replace(/^\s*(- )?/, '').replace(/^(qty|item|note):\s*/, '');
      if (/\]\(/.test(value)) problems.push(`a link in ${key}: links belong in the steps`);
      if (/\[\^/.test(value)) problems.push(`a footnote mark in ${key}: put it in the step that uses it`);
      if (/\s#/.test(afterQuotes(value))) problems.push(hashProblem(key, value));
    }
  }
  return [...new Set(problems)];
}
