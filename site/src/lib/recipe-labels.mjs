// What the Recipes page's boxes offer and which recipes have each, worked out when the site builds.
// A recipe's ingredients and equipment come from its own lists, so they need no tags.
import { FIELDS, findListed } from '../../../scripts/lib/recipes.mjs';

// The ingredients and equipment worth a box: what someone picks a recipe by. The page's text box
// finds every other one. Each is written the way a tag is, with what to look for when that isn't the
// name itself (see findListed).
const LISTED = {
  ingredient: {
    chicken: '', beef: '', turkey: '', sausage: '', ham: '', chickpeas: '', beans: 'kidney beans|pinto beans|black beans|white beans', potatoes: '',
    pasta: 'pasta|noodles', cheese: '', spinach: '', tomatoes: '', 'butternut-squash': '', corn: '', pumpkin: '', chocolate: '', cinnamon: '', 'peanut-butter': '', peanuts: '', oreos: '', 'tortilla-chips': '',
  },
  equipment: { 'slow-cooker': '', blender: '', 'food-processor': '' },
};
const LEGENDS = { ingredient: 'Ingredients', equipment: 'Equipment', cuisine: 'Cuisine', season: 'Season', holiday: 'Holiday', diet: 'Diet', method: 'Method', other: 'Other' };

// Everything a recipe can be found by with a box: its tags (its fields' values are among them, and
// the course isn't, since the page is in sections by course), then what its lists have.
export function labelsOf(tags, lists) {
  const listed = Object.values(LISTED).flatMap((group) => Object.entries(group).filter(([name, term]) => findListed(lists, term || name)).map(([name]) => name));
  return [...new Set([...tags.slice(1), ...listed])];
}

// The groups of boxes, each with only the labels some recipe has: [{ legend, options }].
export function labelGroups(all) {
  const used = new Set(all.flat());
  const known = { ...Object.fromEntries(Object.entries(LISTED).map(([group, names]) => [group, Object.keys(names)])), ...FIELDS };
  known.other = [...used].filter((l) => !Object.values(known).flat().includes(l)).sort((a, b) => a.localeCompare(b));
  return Object.entries(LEGENDS).map(([group, legend]) => ({ legend, options: known[group].filter((l) => used.has(l)) })).filter((g) => g.options.length);
}

// "one-pot" as "One pot".
export const labelName = (l) => (l[0].toUpperCase() + l.slice(1)).replaceAll('-', ' ');
