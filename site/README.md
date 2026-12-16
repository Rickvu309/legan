# legan.app

The landing page and the `legan-web` Cloudflare Worker that serves it.

## What it serves

| Path | Answer |
| --- | --- |
| `/` | The landing page from `dist/` |
| `/api/*` | Passed to `BACKEND_ORIGIN` with its method, headers and streaming body, plus `x-legan-edge` from the `EDGE_SECRET` secret and the visitor's address as `x-legan-client-ip`. While `BACKEND_ORIGIN` is empty, a 503 with `{ "error": { "code": "backend_unavailable" } }` |
| `/login` | The sign-in page: email, then the 6-digit code, or the link from the email (`/login#token=…`, posted to `/api/auth/verify` and removed from the address bar) |
| `/app`, `/app/*` | Until the product bundle ships, a page that names the signed-in account and signs out, and sends a signed-out visitor to `/login` |
| `www.legan.app/*` | A 301 to the same path on `legan.app` |

## Build

`npm run build` writes `dist/` from `src/`. The design system stays the source of truth: the build copies the light tokens from `app/src/design-system/tokens/tokens.css`, `InterVariable.woff2` from `app/src/design-system/fonts/` and the logo paths from `app/src/design-system/foundations/brand.js`. The brand field colors, grain, ring and wave live in `src/styles.css`.

## Check

```sh
npm ci
npm run check
```

`check` builds the page, runs the Worker routing tests and loads every route through the Worker in the pinned Chromium from `app/scripts/chrome.mjs`. It fails on console errors, horizontal scroll at 320 to 1920 wide, layout shift on load, a missing Inter font, serious axe issues, running animations under reduced motion and a primary action that does not lead to `/login`. It also drives sign-in at 390 and 1440 wide against a stand-in for the four `/api/auth` routes: each error message, the code step, the link in the address, `/app`, sign-out, and the page without a backend.

## Try sign-in against a real backend

Run the backend from `server/` with `SITE_ORIGIN=http://localhost:8788`, then run the Worker with `npx --yes wrangler@4.173.1 dev --port 8788 --ip localhost --local-upstream localhost:8788 --var BACKEND_ORIGIN:http://127.0.0.1:8787` and open http://localhost:8788/login. Keep `--local-upstream`: without it, Wrangler rewrites `Origin` to `legan.app` and the backend refuses every POST. Chrome keeps the `Secure` session cookie on `http://localhost`.

## Deploy

From a clean checkout of a green `main`, run `npm ci && npm run deploy` here. It runs `check` first, then `wrangler deploy` for `legan.app` and `www.legan.app`. Set the edge secret once with `npx --yes wrangler@4.173.1 secret put EDGE_SECRET`. The Worker never logs it.
