// Site-wide settings, shared by the pages, the layout, and the build. build.mjs passes its options
// in environment variables, since `astro build` takes no options of its own, and always sets the
// notebook's folder as an absolute path (bundled code can't find it from its own location).
const env = process.env;

export const PUBLIC = env.NOTEBOOK_PUBLIC === '1';
export const ROOT = env.NOTEBOOK_ROOT;
// Workers serves static files up to 25 MiB. Bigger attachments stay on the Mac.
export const MAX_BYTES = Number(env.NOTEBOOK_MAX_BYTES || 25 * 1024 * 1024);

export const REPO = 'https://github.com/samfeldstein/notebook-site';
export const SITE_URL = 'https://notebook-site.samfeldstein.workers.dev';
export const AUTHOR = 'Sam Feldstein';
export const AUTHOR_URL = 'https://samfeldstein.xyz';

// The two highlight sections: readwise/ (synced from Readwise) and highlights/ (passages saved
// from articles, PDFs, and newsletters).
export const READWISE = 'Readwise Highlights';
export const OTHER = 'Other Highlights';

// The Grocery List note, which also gets an offline copy (public/grocery-list/sw.js, whose PAGE
// must match) and is linked from the recipes index.
export const GROCERY_NOTE = 'grocery-list';

export const COURSES = ['breakfast', 'entrees', 'soups', 'sides', 'breads', 'desserts', 'drinks', 'sauces', 'spices'];
// Top-level paths the site uses for its own pages. A root note with one of these ids would collide.
export const RESERVED = ['notes', 'recipes', 'movies', 'tags', 'search', 'readwise', 'highlights', 'static', '_astro', '404'];
