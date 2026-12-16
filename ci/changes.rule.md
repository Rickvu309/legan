# A change runs the CI lanes its paths need, and a path the map cannot place runs everything

`ci/changes.mjs` checks each changed path against an ordered list of rows. The first row that matches decides that path. A change runs the union of its paths' lanes. Everything means all six lanes with every story.

- A `package.json` or `package-lock.json` at any depth runs everything.
- A change under `ci/`, its Markdown included, runs everything.
- A change under `app/.storybook/`, its Markdown included, runs everything.
- Markdown outside `app/src/` runs nothing.
- `packwerk.yml`, `app/.oxlintrc.json`, and a `pack.yml` or `pack_todo.yml` at any depth run the static lane. Only ts-packwerk reads the pack files and only oxlint reads `.oxlintrc.json`, both in static. check-harness reads only .js, .jsx and .css, and Vite, Storybook and the cli import no .yml.
- A change under `cli/` runs the cli lane.
- A change under `app/src/design-system/` runs everything.
- A change to `app/src/data/seed.js` runs everything.
- A change to `app/vite.config.js` runs everything.
- A change under `app/src/pages/`, `app/src/shell/` or `app/src/lib/`, or to `app/src/App.jsx`, runs every lane, with stories limited to the Pages and Checks stories and every docs page. Docs pages link to page stories, and check-stories fails a broken link.

A path no row matches runs everything. So does a diff that cannot be read. A skipped check can break main, and an extra run only costs minutes.
Page changes do not narrow to one page area. Six of the seven page areas import each other in a cycle, and every Pages story mounts the whole App through `StoryPage`.
App changes also run the cli lane. `cli/test` parses every page area's `routes` with Babel and runs `check-harness --strict` over a copy of all of `app/src`. A route edit can pass every static check and still fail `cli test`.
`node ci/run.mjs all` and every push to main run everything.
`ci/changes.test.mjs` holds this rule. Change the rows, this file and the tests together.
