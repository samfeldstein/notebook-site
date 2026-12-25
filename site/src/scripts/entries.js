// The Watchlist page's and Reading List's filters (the code is in lib/entries.mjs, where tests reach it).
import { init } from '../lib/entries.mjs';

init({ document, location, history, random: Math.random });
