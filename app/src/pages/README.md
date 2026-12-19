# app/src/pages: page areas and routes

How a page area is laid out and the routes every area links with. `node ci/dev.mjs brief <path>` prints this with the rest of what applies to a page.

## Your area

Use the [glossary map](../../../GLOSSARY-MAP.md) for product and design terms. Keep document editing, viewing and export code in `src/pages/workspace/documents/`, its own pack. The workspace entry owns the document routes. Helpers that documents and the other workspace pages share live in `src/pages/workspace/kit/`.

- Folder `src/pages/<page>/`, entry `index.jsx` exporting `routes`:
  `export const routes = [{ path: '/projects', area: 'home', layout: 'home', Component: Projects }]`.
  Each route is an object literal whose `path`, `area` and `layout` are plain strings (or `feature.to`): the product build reads them to load each area only when it is opened, and fails when it cannot.
  Components get `{ params, query, path }`. `layout: 'home'` draws the rail and Home sidebar and you render a `<Panel>`;
  `'rail'` draws only the rail (you draw the side column and panel); `'bare'` draws nothing.
- Assign the `actions.*` entries your area owns at module load in `index.jsx`.

## Routes (all areas link with these)

Home (`layout: 'home'`, `area: 'home'`)
- `/issues?tab=assigned|created|subscribed|activity` My issues (2.1-2.4 empty, 2.14) · `/team/:id/issues?tab=active|backlog|all&view=list|board` team issues (2.13, 2.15)
- `/issue/:id` issue (2.17-2.23, 2.26-2.29)
- `/documents?tab=recent|mine|shared` (2.37, 2.38) · `/library` (2.39) · `/document/new` (2.40) · `/document/:id` (2.41-2.43, 2.74-2.75 when restricted)
- `/workspace` workspace home (2.44, 2.45)
- `/initiatives` (2.48, 2.49) · `/initiative/:id` (2.51) · `/projects` (2.52, 2.53) · `/project/:id?tab=overview|updates|issues` (2.55-2.57)
- `/views` (2.58, 2.59) · `/view/:id` · `/automations` (2.60, 2.61) · `/automation/new` (2.62, 2.63) · `/automation/:id` (2.64, 2.65)
- `/members` (2.66) · `/person/:id` (2.67) · `/teams` (2.70) · `/team/:id` team home (2.71, 2.35 empty)

Other rail destinations (`layout: 'rail'`)
- `/inbox`, `/inbox/:id` (3.1, 3.2) area `inbox`
- `/workbench`, `/workbench/:id` (4.1, 4.2) area `workbench` · agent panel (4.3) via `actions.askLegan` · `/agent` agent profile (4.4) area `agent`
- `/reviews`, `/review/:id` (5.x) area `reviews`
- `/search?q=` (6.1-6.3) area `search` · command menu (6.4) via `actions.commandMenu` and `mod+k`

Settings (`layout: 'bare'`, `area: 'settings'`)
- `/settings` overview (7.1), `/settings/:section` (account, notifications, preferences, workspace, members, teams, labels, templates, connections, agents, import, billing, security, audit) and deeper paths like `/settings/connections/gmail`.
