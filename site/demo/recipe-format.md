---
title: Recipe Format
summary: "Recipes live in recipes/<course>/ with their ingredients, equipment, and steps in the front matter, and get their own filterable section."
tags: [docs, recipes, cooking]
created: 2026-10-27
updated: 2026-12-20
---

Recipes are notes with a few extra rules. They live in folders by course: `recipes/soups/tomato-soup.md`. [The Recipes page](/recipes/) groups them by course and filters them by name or tag, time, and effort.

## Front matter

```yaml
---
title: Tomato Soup
created: 2026-10-27
tags: [soups, vegetarian, pantry]
total_minutes: 35
servings: 4
effort: low
ingredients:
  - qty: 1 (28 oz) can
    item: whole peeled tomatoes
equipment:
  - Pot
steps:
  - |-
    Simmer **1 (28 oz) can whole peeled tomatoes** for 20 minutes.
---
```

- The **first tag** is the course, matching the folder. The rest are filter tags.
- **`total_minutes`**, **`servings`**, and **`effort`** (low, medium, or high) become the facts line under the title, and power the filters.

- **`ingredients`** is a list of `qty`, `item`, and `note`, or a map of parts (a crust and a filling) to such lists. **`equipment`** is a plain list. **`steps`** are literal blocks (`- |-`), each naming its ingredients in bold with their amounts.
- The page renders them as Ingredients, Equipment, and Instructions sections, so every recipe looks the same, and the build fails on a recipe whose front matter isn't valid YAML or, unless it's a placeholder, has no ingredients or steps.

## The body

Optional "Serving" and "Notes" sections, and footnotes for the asides, which a step can mark. See [Tomato Soup](recipes/soups/tomato-soup.md) and [Sheet Pan Chickpeas](recipes/entrees/sheet-pan-chickpeas.md).
