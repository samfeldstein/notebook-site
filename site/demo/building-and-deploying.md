---
title: Building and Deploying
summary: "Build with Astro in a few seconds, test with node --test, and deploy to Cloudflare Workers, with or without the login."
tags: [docs, setup]
created: 2026-10-27
updated: 2026-12-22
---

The site is built with [Astro](https://astro.build), with `marked` rendering each note's Markdown. It needs Node 22.23.4 or later.

## Build, test, and preview

From the `site/` folder:

```sh
npm install
node build.mjs --public
node --test test.mjs
npx wrangler dev --config wrangler.public.jsonc
```

`--public` builds this demo from `demo/`. Without it, the build reads the notebook one folder up (not published with this code) and makes the private version. `--root=<folder>` points it at any notebook, and `--out=<folder>` changes where the pages go (`dist/` by default). `build.mjs` passes these to Astro, which builds into `<folder>.next` first; the new pages replace the old ones only when the build succeeds.

Each test builds a tiny notebook in a temporary folder, so a real notebook is never touched. The Worker's token check is tested with keys made up on the spot. The last command keeps running to serve the preview; stop it with Ctrl-C.

## Deploy

Both versions are Cloudflare Workers, connected to a GitHub repository and deployed on every push by Workers Builds, Cloudflare's built-in Git deploys. The private version deploys from my private notebook; this demo deploys from the public repository.

| Setting | Private | Public demo |
|---|---|---|
| Root directory | `site` | `site` |
| Build command | `npm ci && node build.mjs` | `npm ci && node build.mjs --public` |
| Deploy command | `npx wrangler deploy` | `npx wrangler deploy --config wrangler.public.jsonc` |
| Worker code | `worker.js` checks the Access token | None; static files only |
| Login | Cloudflare Access | None |

For the private version, turn on Access for the Worker's address, then fill in your own team domain and the Access app's AUD tag (its audience ID, shown in the app's settings) in `vars` in `wrangler.jsonc`. If they're empty or wrong, the Worker turns every request away. See [Privacy and Hosting](privacy-and-hosting.md).
