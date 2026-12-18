# legan.app

The landing page and the `legan-web` Cloudflare Worker that serves it.

## What it serves

| Path | Answer |
| --- | --- |
| `/` | The landing page from `dist/` for a signed-out visitor (`private, no-cache`, `Vary: cookie`). With the `__Host-legan_session` cookie the Worker asks `/api/auth/session` (1.5 seconds at most) and redirects a signed-in visitor to `/<slug>`, or to `/login` while the workspace is not named yet. With no cookie there is no backend call, and a backend that is down, slow or refusing gives the landing page |
| `/api/*` | Passed to `BACKEND_ORIGIN` with its method, headers and streaming body, plus `x-legan-edge` from the `EDGE_SECRET` secret and the visitor's address as `x-legan-client-ip`. While `BACKEND_ORIGIN` is empty, a 503 with `{ "error": { "code": "backend_unavailable" } }` |
| `/login` | The sign-in page: `login.html` from the app build in `dist/assets/app/`, with the app's security headers from `worker/headers.js` plus `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and `private, no-store`. The screens live in `app/src/auth/` and are built only from the design system. Email, then the 6-digit code, or the link from the email (`/login#token=…`, posted to `/api/auth/verify` and removed from the address bar). An account with no workspace then sees one step: "Workspace name" with the `legan.app/<slug>` preview, and an editable address when the server refuses the slug. Afterwards it goes to `?next=` (same-site workspace paths only) or `/<slug>`. A signed-in visitor with a workspace is redirected the same way by the Worker |
| `/<slug>`, `/<slug>/*` | The product app's `index.html` from `dist/assets/app/`, `no-store`, with the headers in `worker/headers.js`. A first segment is a workspace when it is 3 to 32 of `a-z`, `0-9` and `-` and not in `reserved` in `server/src/modules/identity/address.json`. `worker/address.test.mjs` fails when this Worker, the built site or an app route uses a slug-shaped top-level name that is not in that list. A signed-out visitor goes to `/login?next=<the address>` before anything draws, and an address with another slug becomes the account's own |
| `/assets/app/*` | The app's files. Hashed names are cached for a year, others for an hour, and a missing file is a plain-text 404. The build copies `src/recover.js` here and loads it before the module script in `index.html` and `login.html`. When a deploy leaves a page asking for a file its Worker version does not have, it says "Updating Legan…" and reloads the page at growing gaps for about 30 seconds, then shows a Reload button (see "What a site deploy looks like to a browser" in `docs/LEGAN-DEPLOY.md`) |
| `/app`, `/app/*` | A 302 to `/<slug>/*` for a signed-in visitor, keeping the rest of the path, the query and (in the browser) the hash. Otherwise the app, which sends the visitor on |
| `www.legan.app/*` | A 301 to the same path on `legan.app` |
| Mail to `task@in.legan.app` and `task+…@in.legan.app` | The `email` handler, see Task email |

## Build

`npm run build` writes `dist/` from `src/`, then builds the app from `../app` with `vite build --mode product` into `dist/assets/app/`. That build has two entries: `index.html` for the app and `login.html` for sign-in, which loads only the sign-in screens and the design system chunk the app shares, so it needs `npm ci --prefix app` from the repository root first. Every build and every deploy ships an app built from the same checkout. `npm run deploy` then runs `scripts/carry.mjs`, which copies the hashed files the live release still serves into `dist/` and records them in `dist/version.json`. Pages from the previous release then find their files during and after the deploy (see "What a site deploy looks like to a browser" in `docs/LEGAN-DEPLOY.md`). The design system stays the source of truth: the build copies the light tokens from `app/src/design-system/tokens/tokens.css`, `InterVariable.woff2` from `app/src/design-system/fonts/` and the logo paths from `app/src/design-system/foundations/brand.js`. Shared page styles live in `src/base.css`, with landing styles in `src/landing.css` and demonstrations in `src/landing.js`. The field animations and interaction states live in `src/motion.css`. The shared timing, visibility and pointer effects live in `src/motion.js`. The landing page uses the smaller Inter subset in `src/fonts/`. Vite bundles the demonstrations and loads the app’s Word exporter on demand. The examples run entirely in the browser.

## Check

```sh
npm ci
npm run check
```

`check` builds the page, runs the Worker routing tests and loads every route through the Worker in the pinned Chromium from `app/scripts/chrome.mjs`. It fails on console errors, horizontal scroll at 320 to 1920 wide, layout shift on load, a missing Inter font, serious axe issues, running animations under reduced motion and a primary action that does not lead to `/login`. It also drives sign-in at 390 and 1440 wide against a stand-in for the four `/api/auth` routes and the three `/api/sync` routes: each error message, the code step, the whole flow by keyboard alone, the page in a light and a dark system theme, the link in the address, the workspace step with a taken address, the app at `/<slug>`, `/`, `/login`, `/app/#/projects`, `/app/projects/launch-plan` and another slug all landing on the account's own address with the hash kept, a reload of `/<slug>#/projects`, Log out from the workspace menu, a signed-out `/<slug>/…` that goes to `/login?next=…` without drawing the app and comes back there after sign-in, and the "can't be reached" screen without a backend. Any Content-Security-Policy violation fails it.

## Try sign-in against a real backend

Run the backend from `server/` with `SITE_ORIGIN=http://localhost:8788`, then run the Worker with `npx --yes wrangler@4.173.1 dev --port 8788 --ip localhost --local-upstream localhost:8788 --var BACKEND_ORIGIN:http://127.0.0.1:8787` and open http://localhost:8788/login. Keep `--local-upstream`: without it, Wrangler rewrites `Origin` to `legan.app` and the backend refuses every POST. Chrome keeps the `Secure` session cookie on `http://localhost`.

## Task email

Email Routing hands each message for `task@in.legan.app` to this Worker's `email` handler (`worker/email.js`). The handler reads the raw message and posts it to `BACKEND_ORIGIN/api/channels/email/inbound` with these headers:

- `content-type: message/rfc822`
- `x-legan-envelope-from`, `x-legan-envelope-to`, `x-legan-raw-size`, `x-legan-timestamp`
- `x-legan-signature: v1=<hex>`, an HMAC-SHA256 with `CHANNELS_EMAIL_SECRET` over `v1\n<ts>\n<from>\n<to>\n<raw size>\n<sha256 of the body>`
- `x-legan-edge`

What happens to a message:

| Case | Result |
| --- | --- |
| Backend answers 202 (stored) or 200 (already stored) | Accepted |
| Any other answer, a network error, or `BACKEND_ORIGIN`/`CHANNELS_EMAIL_SECRET` missing | The handler throws. Cloudflare gives the sending server a temporary 4xx, and that server retries |
| Message over 20 MB | Only its header block goes to the backend, which records it as held. Then `setReject` gives the sender a permanent 5xx that says why |

### Cloudflare setup (once, by a person with the zone)

1. **Turn on Email Routing for the subdomain.**
   - In the dashboard, go to Email Service, then Email Routing. Select `legan.app`, open Settings, then Subdomains, and add `in.legan.app`. Cloudflare adds and locks these records on the subdomain:
     - `MX` to `route1.mx.cloudflare.net`, `route2.mx.cloudflare.net` and `route3.mx.cloudflare.net`
     - `TXT "v=spf1 include:_spf.mx.cloudflare.net ~all"`
     - a DKIM `TXT` at `cf2024-1._domainkey.in.legan.app`
   - Check it with `dig +short MX in.legan.app`.
   - The API call `POST /zones/{zone_id}/email/routing/dns {"name":"in.legan.app"}` may do the same. It has not been tested on a subdomain.
2. **Turn on subaddressing,** so `task+w-<token>@in.legan.app` matches the `task@` rule. Use Email Routing, then Settings, then Subaddressing, or call `PATCH /zones/{zone_id}/email/routing {"support_subaddress":true}`. This setting covers the whole zone.
3. **Set the Worker secret.**
   - Generate a value with `openssl rand -base64 48`.
   - In this folder, run `npx --yes wrangler@4.173.1 secret put CHANNELS_EMAIL_SECRET`.
   - Set the same value as `CHANNELS_EMAIL_SECRET` on the backend.
   - `BACKEND_ORIGIN` and `EDGE_SECRET` must already be set.
4. **Deploy the Worker,** so the `email` handler exists: `npm ci && npm run deploy`.
5. **Create the rule:** Email Routing, then Routing rules, then Create address. Use the custom address `task@in.legan.app` with the action Send to a Worker, `legan-web`. This rule is not in `wrangler.jsonc`, because `"addresses"` makes `wrangler deploy` sync routing rules, and every landing-page deploy would then fail until step 1 is done. Once Email Routing is live, adding `"addresses": ["task@in.legan.app"]` at the top level is an option. Catch-all rules work only on the apex, so the subdomain needs this literal rule.
6. **Check.**
   - Run `npx --yes wrangler@4.173.1 tail legan-web`.
   - Mail `task@in.legan.app` from the address you signed in with.
   - The tail shows the `email` event with no exception, and the backend logs `channels.email_received` with `status: accepted`.

## Deploy

From a clean checkout of a green `main`, run `npm ci --prefix app && npm ci --prefix site && npm --prefix site run deploy` from the repository root. It runs `check` first, then `wrangler deploy` for `legan.app` and `www.legan.app`. Set the edge secret once with `npx --yes wrangler@4.173.1 secret put EDGE_SECRET`. The Worker never logs it. [docs/LEGAN-DEPLOY.md](../docs/LEGAN-DEPLOY.md) says where its value and `BACKEND_ORIGIN` come from, and `node ci/smoke.mjs https://legan.app` checks the pass-through after a deploy.
