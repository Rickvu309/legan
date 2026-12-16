# legan.app

The landing page and the `legan-web` Cloudflare Worker that serves it.

## What it serves

| Path | Answer |
| --- | --- |
| `/` | The landing page from `dist/` |
| `/api/*` | Passed to `BACKEND_ORIGIN` with its method, headers and streaming body, plus `x-legan-edge` from the `EDGE_SECRET` secret and the visitor's address as `x-legan-client-ip`. While `BACKEND_ORIGIN` is empty, a 503 with `{ "error": { "code": "backend_unavailable" } }` |
| `/login`, `/app`, `/app/*` | A sign-in placeholder until the product bundle ships |
| `www.legan.app/*` | A 301 to the same path on `legan.app` |

## Build

`npm run build` writes `dist/` from `src/`. The design system stays the source of truth: the build copies the light tokens from `app/src/design-system/tokens/tokens.css`, `InterVariable.woff2` from `app/src/design-system/fonts/` and the logo paths from `app/src/design-system/foundations/brand.js`. The brand field colors, grain, ring and wave live in `src/styles.css`.

## Check

```sh
npm ci
npm run check
```

`check` builds the page, runs the Worker routing tests and loads every route through the Worker in the pinned Chromium from `app/scripts/chrome.mjs`. It fails on console errors, horizontal scroll at 320 to 1920 wide, layout shift on load, a missing Inter font, serious axe issues, running animations under reduced motion and a primary action that does not lead to `/login`.

## Deploy

From a clean checkout of a green `main`, run `npm ci && npm run deploy` here. It runs `check` first, then `wrangler deploy` for `legan.app` and `www.legan.app`. Set the edge secret once with `npx --yes wrangler@4.173.1 secret put EDGE_SECRET`. The Worker never logs it.
