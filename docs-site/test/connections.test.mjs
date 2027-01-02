import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pages } from './pages.mjs'
import { mdxToMarkdown } from '../src/mdx/markdown.mjs'

const folder = 'docs/connect-an-agent/'
const guide = pages.filter(({ path }) => path.startsWith(folder))
const page = name => guide.find(({ path }) => path === folder + name + '.mdx')?.text ?? ''

test('the whole connection guide waits together', () => {
  assert.equal(guide.length, 8)
  for (const { path, text } of guide) assert.match(text, /^waits: connections$/m, path)
})

for (const [name, step] of Object.entries({
  'claude-code': 'claude mcp add --transport http',
  codex: 'codex mcp login',
  'grok-build': 'grok mcp add --transport http',
  cursor: 'mcpServers',
  chatgpt: 'Add custom MCP server',
  'claude-ai': 'Custom',
})) test(`${name} has a setup step, the address and a way back`, () => {
  const text = page(name)
  assert.ok(text.includes(step))
  assert.ok(text.includes('https://mcp.legan.app/mcp'))
  assert.match(text, /## If .*\n\n\S/)
  assert.ok(page('index').includes(`(/connect-an-agent/${name})`))
})

test('the guide explains what to watch and what continues', () => {
  const text = page('levels-and-limits')
  for (const words of [/misled.*watch/, /test steps/, /missing proof/, /outside.*web/, /disconnect.*computer.*in line/i, /All projects.*create or delete a project/, /Claude Code can run.*Codex can too if.*workspace.*versions.*Grok Build can't/, /Before delivery.*current results again.*computer.*can fail/]) assert.match(text, words)
})

test('the app can leave out its name and a Business admin installs the ChatGPT plugin', () => {
  assert.match(page('index'), /hasn't checked the app.*gives none.*where it goes back to/)
  assert.match(page('chatgpt'), /Business workspace.*admin or owner[\s\S]*install the plugin[\s\S]*new conversation.*`@`.*Legan/)
})

test('the Factory explains who can approve only when connections open', () => {
  for (const name of ['index', 'write-a-blueprint']) {
    const source = pages.find(({ path }) => path === `docs/software-factory/${name}.mdx`).text
    const shown = connections => mdxToMarkdown(source, { open: { connections } })
    assert.doesNotMatch(shown(false), /Full control/)
    assert.match(shown(true), /Full control.*approve/)
    assert.doesNotMatch(shown(true), /Only you can approve/)
  }
})
