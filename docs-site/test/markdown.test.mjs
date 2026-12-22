import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { componentToMarkdown, mdxToMarkdown } from '../src/mdx/markdown.mjs'

const origin = 'https://docs.legan.app'

test('every contract component has a Markdown form', () => {
  assert.deepEqual(Object.keys(componentToMarkdown).sort(), ['Accordion', 'Callout', 'Card', 'Cards', 'Kbd', 'Screenshot', 'Step', 'Steps', 'Tab', 'Tabs'])
})

test('frontmatter is dropped and plain Markdown stays as written', () => {
  const md = mdxToMarkdown('---\ntitle: A\ndescription: B\n---\n\nSome **bold** and `code`.\n\n## Section\n\n- one\n- two\n')
  assert.equal(md, 'Some **bold** and `code`.\n\n## Section\n\n- one\n- two\n')
})

test('callouts become blockquotes led by their title or tone', () => {
  assert.equal(mdxToMarkdown('<Callout tone="pending">Check the folder.</Callout>'), '> **Caution**: Check the folder.\n')
  assert.equal(mdxToMarkdown('<Callout tone="error" title="This deletes data">\nIt cannot be undone.\n</Callout>'), '> **This deletes data**: It cannot be undone.\n')
  assert.equal(mdxToMarkdown('<Callout>\nA note.\n</Callout>'), '> **Note**: A note.\n')
})

test('steps become a numbered list with titles in bold', () => {
  const md = mdxToMarkdown('<Steps>\n<Step title="Install">\nRun it.\n</Step>\n<Step title="Connect">\nPair it.\n</Step>\n</Steps>')
  assert.equal(md, '1. **Install**\n\n   Run it.\n\n2. **Connect**\n\n   Pair it.\n')
})

test('cards become a link list, absolute when an origin is given', () => {
  const source = '<Cards>\n<Card title="Quickstart" href="/get-started/quickstart" icon="book">Send a request.</Card>\n<Card title="Out" href="https://example.com">Elsewhere.</Card>\n</Cards>'
  assert.equal(mdxToMarkdown(source), '- [Quickstart](/get-started/quickstart): Send a request.\n- [Out](https://example.com): Elsewhere.\n')
  assert.match(mdxToMarkdown(source, { origin }), /\[Quickstart\]\(https:\/\/docs\.legan\.app\/get-started\/quickstart\)/)
})

test('keys, tabs and accordions keep their text', () => {
  assert.equal(mdxToMarkdown('Press <Kbd>⌘</Kbd> <Kbd>K</Kbd>.'), 'Press ⌘ K.\n')
  assert.equal(mdxToMarkdown('<Tabs items={["macOS", "Linux"]}>\n<Tab value="macOS">Use Terminal.</Tab>\n<Tab value="Linux">Use a shell.</Tab>\n</Tabs>'), '**macOS**\n\nUse Terminal.\n\n**Linux**\n\nUse a shell.\n')
  assert.equal(mdxToMarkdown('<Accordion title="Why?">\nBecause.\n</Accordion>'), '**Why?**\n\nBecause.\n')
})

test('screenshots become an image with an origin and vanish without one', () => {
  const source = '<Screenshot story="pages--settings-members" alt="The Members settings page" />'
  assert.equal(mdxToMarkdown(source), '')
  assert.equal(mdxToMarkdown(source, { origin }), '![The Members settings page](https://docs.legan.app/shots/pages--settings-members-light.webp)\n')
})

test('code fences keep the language and drop the meta', () => {
  assert.equal(mdxToMarkdown('```ts title="a.ts" {1}\nconst a = 1\n```'), '```ts\nconst a = 1\n```\n')
})

test('the kitchen sink converts with no JSX left', () => {
  const md = mdxToMarkdown(readFileSync(join(import.meta.dirname, 'fixtures/kitchen-sink.mdx'), 'utf8'), { origin })
  assert.ok(!/<\/?[A-Z]/.test(md), md)
  assert.match(md, /\| Channel +\| Where you send work/)
  assert.match(md, /^1\. \*\*Install the runner\*\*/m)
})
