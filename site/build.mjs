// Builds the private web version of the notebook with Astro: Markdown in, static HTML out (site/dist/).
// Cloudflare runs it on every push to main; the demo note "Building and Deploying" describes the setup.
// Only files Git tracks are published, so the Git-ignored inboxes and exports never leave the Mac.
// --public builds the public demo instead, from the sample notes in site/demo/ (which are also the
// docs), with search engines allowed and a footer pointing to the code.
//   node site/build.mjs [--public] [--root=<notebook>] [--out=<dir>] [--max-bytes=<n>]
// Astro builds into <out>.next, which replaces <out> only once the build succeeds, so a failed
// build leaves the last good one in place (site/dev.mjs keeps serving it).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const PUBLIC = argv.includes('--public');
const ROOT = path.resolve(option('root') ?? (PUBLIC ? path.join(SITE, 'demo') : path.join(SITE, '..')));
const OUT = path.resolve(option('out') ?? path.join(SITE, 'dist'));
const next = `${OUT}.next`;
const old = `${OUT}.old`;

for (const dir of [next, old]) fs.rmSync(dir, { recursive: true, force: true });
const astro = path.join(SITE, 'node_modules', 'astro', 'bin', 'astro.mjs');
// An output folder outside site/ gets its working files in the shared site/.astro/, so two such
// builds at once (like two test runs) can collide; builds inside site/ (dist/, dist-demo/) don't.
const result = spawnSync(process.execPath, [astro, 'build', '--silent', '--outDir', next], {
  cwd: SITE,
  stdio: 'inherit',
  env: {
    ...process.env,
    NOTEBOOK_ROOT: ROOT,
    NOTEBOOK_OUT: OUT,
    NOTEBOOK_CWD: process.cwd(),
    NOTEBOOK_PUBLIC: PUBLIC ? '1' : '',
    NOTEBOOK_MAX_BYTES: option('max-bytes') ?? '',
    ASTRO_TELEMETRY_DISABLED: '1',
  },
});
if (result.status !== 0) {
  fs.rmSync(next, { recursive: true, force: true });
  process.exit(result.status ?? 1);
}
// Swap in the new build: the old one stays servable until the moment the new one takes its place.
if (fs.existsSync(OUT)) fs.renameSync(OUT, old);
fs.renameSync(next, OUT);
fs.rmSync(old, { recursive: true, force: true });
