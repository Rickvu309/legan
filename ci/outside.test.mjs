import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const PLACES = {
  'the web row on the issue page': ['app/src/pages/issue/IssuePage.tsx', /<IssueWeb /],
  'the settings line': ['app/src/pages/settings/thisComputer.tsx', /forwarded, quoted or attached/],
  'the page on Claude Code and Codex': ['docs-site/content/docs/your-computer/claude-code-and-codex.mdx', /forwarded, quoted or attached/],
  'the page on what runs where': ['docs-site/content/docs/your-computer/what-runs-where.mdx', /forwarded, quoted or attached/],
}

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('the app and the docs say what the rules for someone else’s text do exactly when those rules are on', () => {
  const on = /^export const outsideRules = \{ on: (true|false) \}$/m.exec(read('server/src/modules/runs/reach.ts'))?.[1]
  assert.ok(on, 'reach.ts names the switch')
  const said = Object.fromEntries(Object.entries(PLACES).map(([name, [path, words]]) => [name, words.test(read(path))]))
  assert.deepEqual(said, Object.fromEntries(Object.keys(PLACES).map(name => [name, on === 'true'])))
})
