// The Movies page's filters, sort, and Pick one (the code is in lib/movies.mjs, where tests reach it).
import { init } from '../lib/movies.mjs';

init({ document, location, history, random: Math.random });
