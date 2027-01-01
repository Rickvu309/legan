# Legan

Private AI agent for professionals with a Linear-style work app.

- `app/`: React app and Storybook design system (`cd app && bun install --frozen-lockfile && bun run storybook`)
- `server/`: Node 24 Hono + Postgres backend (`cd server && bun install --frozen-lockfile && bun run test`)
- `site/`: Cloudflare Worker (landing page and installers at `https://legan.app`, the task app at `https://office.legan.app`, the Factory at `https://factory.legan.app` once the split is on)
- `runner/`: Local computer runner
- `cli/`: `node cli --help`
- `ci/`: `node ci/run.mjs quick`

Legan's own code is open source under the [MIT License](LICENSE). The parts of others keep their own licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Other companies' names and logos belong to their owners, and the MIT License gives no right to use them.
