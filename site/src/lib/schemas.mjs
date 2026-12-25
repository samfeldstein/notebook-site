// The front matter each kind of page may have. A page whose front matter doesn't fit fails the
// build with its file and field. Unknown keys are allowed, except in an ingredient. Values are
// strings: notes are read by scripts/lib/notes.mjs, and recipes as YAML with every value a string.
import { z } from 'astro/zod';
import { FIELDS, recipeProblems } from '../../../scripts/lib/recipes.mjs';

const text = z.string().optional();
const list = z.array(z.string()).default([]);
const common = { title: z.string(), tags: list, aliases: list };
const ingredient = z.object({ qty: text, item: z.string(), note: text }).strict();

export const schemas = {
  note: z.object({ ...common, summary: text, created: text, updated: text }).loose(),
  recipe: z
    .object({
      ...common,
      created: text,
      // Any value builds; check holds them to the lists in FIELDS.
      ...Object.fromEntries(Object.keys(FIELDS).map((f) => [f, z.union([z.string(), z.array(z.string())]).optional()])),
      total_minutes: text,
      servings: text,
      effort: z.enum(['low', 'medium', 'high']).optional(),
      ingredients: z.union([z.array(ingredient), z.record(z.string(), z.array(ingredient))]).optional(),
      equipment: z.array(z.string()).optional(),
      steps: z.array(z.string()).optional(),
    })
    .loose()
    // Every recipe but a placeholder has ingredients and steps (the rules in scripts/lib/recipes.mjs).
    .superRefine((d, ctx) => {
      if (d.tags.includes('placeholder')) return;
      for (const problem of recipeProblems(d)) ctx.addIssue({ code: 'custom', message: problem, path: [] });
    }),
  readwise: z.object({ ...common, author: text, category: text, source_url: text, summary: text }).loose(),
  highlight: z.object({ ...common, author: text, feed: text, category: text, published: text, source_url: text, summary: text }).loose(),
};
