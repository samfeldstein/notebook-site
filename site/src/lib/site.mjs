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
export const AUTHOR_URL = 'https://samfeldstein.com';

// The two highlight sections: readwise/ (synced from Readwise) and highlights/ (passages saved
// from articles, PDFs, and newsletters).
export const READWISE = 'Readwise Highlights';
export const OTHER = 'Other Highlights';

export const COURSES = ['breakfast', 'entrees', 'soups', 'sides', 'breads', 'desserts', 'drinks', 'sauces', 'spices'];
// Top-level paths the site uses for its own pages. A root note with one of these ids would collide.
// movies and watch-list are old addresses that worker.js sends to /watchlist/.
export const RESERVED = ['notes', 'recipes', 'watchlist', 'tags', 'search', 'readwise', 'highlights', 'static', '_astro', '404', 'movies', 'watch-list'];
