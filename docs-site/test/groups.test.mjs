import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { OPEN, withoutHeld } from '../src/held.mjs'
import { PRODUCTS } from '../src/products.mjs'
import { buildTree, readContent } from '../src/tree/tree.mjs'

const content = join(import.meta.dirname, '../content')
const tree = buildTree(withoutHeld(readContent(content)))
const [APP, FACTORY, ROUTER, BOT] = ['task', 'factory', 'router', 'bot'].map(key => PRODUCTS.find(product => product.key === key).name)

const under = (base, names) => names.map(name => `${base}/${name}`)

const connections = ['/connect-an-agent', ...under('/connect-an-agent', ['claude-code', 'codex', 'grok-build', 'cursor', 'chatgpt', 'claude-ai', 'levels-and-limits'])]

const PAGES = {
  docs: [
    ['Start', ['/', '/get-started/quickstart', ...under('/how-it-works', ['what-legan-is', 'how-the-products-fit', 'how-it-fits-together', 'stages'])]],
    [APP, under('/product', ['work', 'agent', ...(OPEN.subagents ? ['sub-agents'] : []), 'documents-and-decks', 'files', 'templates', 'labels-and-lists', 'search'])],
    [FACTORY, ['/software-factory', ...under('/software-factory', ['quickstart', 'find-your-way', 'write-a-requirement', 'write-a-blueprint', 'work-with-the-agent', 'make-a-work-order', 'get-a-computer-ready', 'build-a-work-order', 'review-and-accept', 'deliver-a-pull-request', 'test-the-work', 'collect-feedback', 'what-a-build-can-do', 'when-a-build-fails'])]],
    [ROUTER, ['/get-started/connect-your-computer', ...under('/your-computer', ['install', 'rented-machine', 'claude-code-and-codex', 'grok-build', 'hub', 'what-runs-where']), '/software-factory/use-an-account-on-another-computer', '/your-computer/troubleshooting']],
    [BOT, under('/channels', [...(OPEN.conversation ? ['your-conversation'] : []), 'email', 'telegram'])],
    ...(OPEN.connections ? [['Connect an agent', connections]] : []),
    ['Admin and access', under('/admin', ['workspace', 'people', 'importing'])],
    ['Resources', under('/resources', ['new-address', 'changelog', 'keyboard-shortcuts', 'support'])],
  ],
  'use-cases': [
    [null, ['/use-cases', ...under('/use-cases', ['client-memo-from-email-thread', 'reply-to-a-client-email', 'one-page-brief-from-a-long-file', 'meeting-notes-to-deck', 'report-to-board-deck', 'weekly-status-report', 'proposal-from-a-template', 'research-brief', 'tidy-a-contract-draft'])]],
  ],
  learn: [
    [null, ['/learn']],
    ['Get set up', under('/learn/tutorials/get-set-up', ['create-your-workspace', 'connect-your-computer'])],
    ['Work', under('/learn/tutorials/work', ['send-your-first-request', 'follow-a-run-and-reply', 'attach-a-file-to-a-request', 'hand-an-issue-to-legan'])],
    ['Documents and decks', under('/learn/tutorials/documents-and-decks', ['switch-between-reading-and-layout', 'export-a-document-to-word', 'export-a-deck-to-powerpoint', 'create-a-document-template'])],
    [BOT, under('/learn/tutorials/channels', ['send-a-request-by-email', 'connect-telegram-and-send-a-request'])],
    [ROUTER, under('/learn/tutorials/your-computer', ['switch-between-claude-code-and-codex', 'update-the-runner'])],
    ['Best practices', under('/learn/best-practices', ['write-a-request-the-agent-can-finish', 'review-a-draft-quickly', 'keep-templates-that-work', 'when-to-split-work'])],
    ['Learning paths', under('/learn/paths', ['for-professionals', 'for-team-admins', 'roll-out-to-a-team'])],
  ],
}

const ADDED = [...connections, '/product/sub-agents', '/software-factory/quickstart', '/how-it-works/how-the-products-fit', '/how-it-works/stages', '/your-computer/hub', '/your-computer/rented-machine', '/your-computer/grok-build', '/channels/your-conversation']
const published = Object.values(PAGES).flat().flatMap(([, urls]) => urls).filter(url => !ADDED.includes(url))

const groupsOf = (nodes, title = null) => {
  const groups = []
  const own = nodes.filter(node => node.type === 'page').map(node => node.url)
  if (own.length) groups.push([title, own])
  for (const node of nodes) if (node.type === 'folder') groups.push(...groupsOf(node.children, node.title))
  return groups
}

test('the 72 addresses published before the sidebar went by product all stay', () => {
  assert.equal(new Set(published).size, 72)
  const built = new Set(tree.pages.map(page => page.url))
  assert.deepEqual(published.filter(url => !built.has(url)), [])
})

for (const tab of tree.tabs) {
  test(`${tab.label} holds its groups in order, with every page in its own group`, () => {
    assert.deepEqual(groupsOf(tab.children), PAGES[tab.id])
  })
}

test('the sidebar lists every page once', () => {
  const listed = tree.tabs.flatMap(tab => groupsOf(tab.children)).flatMap(([, urls]) => urls)
  assert.deepEqual([...new Set(listed)], listed)
  assert.deepEqual(tree.errors, [])
  assert.deepEqual(tree.warnings, [])
})
