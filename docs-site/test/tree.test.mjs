import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTree, neighbours, readFrontmatter, urlFor, TABS } from '../src/tree/tree.mjs'
import { groupOf } from '../scripts/llms.mjs'
import { searchAttributes } from '../src/search/attributes.ts'

const page = (path, title = path, description = 'About ' + path) => ({ path, frontmatter: { title, description } })
const meta = (path, value) => ({ path, meta: value })
const titles = nodes => nodes.map(node => node.type === 'separator' ? `--${node.label}--` : node.type === 'folder' ? `[${node.title}]` : node.title)

test('urls follow the tab base and treat index as the folder url', () => {
  const [docs, , learn] = TABS
  assert.equal(urlFor(docs, ['index']), '/')
  assert.equal(urlFor(docs, ['product', 'work']), '/product/work')
  assert.equal(urlFor(learn, ['index']), '/learn')
  assert.equal(urlFor(learn, ['tutorials', 'index']), '/learn/tutorials')
  assert.equal(urlFor(learn, ['tutorials', 'send-your-first-request']), '/learn/tutorials/send-your-first-request')
})

test('meta.json orders pages, separators and the rest alphabetically', () => {
  const tree = buildTree([
    meta('docs/meta.json', { pages: ['index', 'product'] }),
    page('docs/index.mdx', 'Introduction'),
    meta('docs/product/meta.json', { title: 'Product', pages: ['work', '---More---', '...'] }),
    page('docs/product/work.mdx', 'Work'),
    page('docs/product/search.mdx', 'Search'),
    page('docs/product/agent.mdx', 'Agent'),
  ])
  const docs = tree.tabs.find(tab => tab.id === 'docs')
  assert.deepEqual(titles(docs.children), ['Introduction', '[Product]'])
  assert.deepEqual(titles(docs.children[1].children), ['Work', '--More--', 'Agent', 'Search'])
  assert.deepEqual(docs.pages.map(p => p.url), ['/', '/product/work', '/product/agent', '/product/search'])
  assert.deepEqual(tree.errors, [])
})

test('nested folders become children with depth, titled by meta or index', () => {
  const tree = buildTree([
    meta('learn/meta.json', { pages: ['index', 'tutorials'] }),
    page('learn/index.mdx', 'All tutorials'),
    page('learn/tutorials/index.mdx', 'Tutorials home'),
    page('learn/tutorials/first.mdx', 'First'),
    page('learn/tutorials/deeper/one.mdx', 'One'),
  ])
  const learn = tree.tabs.find(tab => tab.id === 'learn')
  const folder = learn.children[1]
  assert.equal(folder.type, 'folder')
  assert.equal(folder.title, 'Tutorials home')
  assert.equal(folder.depth, 1)
  assert.deepEqual(titles(folder.children), ['Tutorials home', '[Deeper]', 'First'])
  assert.equal(folder.children[1].depth, 2)
  assert.equal(learn.pages.find(p => p.title === 'One').url, '/learn/tutorials/deeper/one')
})

test('missing entries are skipped with a warning', () => {
  const tree = buildTree([
    meta('docs/meta.json', { pages: ['index', 'get-started', 'gone'] }),
    page('docs/index.mdx', 'Introduction'),
  ])
  assert.equal(tree.pages.length, 1)
  assert.ok(tree.warnings.some(w => w.includes('"get-started"')))
  assert.ok(tree.warnings.some(w => w.includes('"gone"')))
  assert.deepEqual(tree.errors, [])
})

test('a group lists a page of another folder by its address, and the page keeps that address', () => {
  const tree = buildTree([
    meta('docs/meta.json', { pages: ['start', 'other', 'router'] }),
    page('docs/index.mdx', 'Home'),
    meta('docs/start/meta.json', { title: 'Start', pages: ['/', 'quickstart'] }),
    page('docs/start/quickstart.mdx', 'Quickstart'),
    page('docs/start/connect.mdx', 'Connect'),
    meta('docs/other/meta.json', { pages: ['...'] }),
    page('docs/other/stays.mdx', 'Stays'),
    page('docs/other/moves.mdx', 'Moves'),
    meta('docs/router/meta.json', { title: 'Router', pages: ['/start/connect', 'install', '/other/moves', '/not/written'] }),
    page('docs/router/install.mdx', 'Install'),
  ])
  const [docs] = tree.tabs
  assert.deepEqual(docs.children.map(group => [group.title, ...titles(group.children)]), [['Start', 'Home', 'Quickstart'], ['Other', 'Stays'], ['Router', 'Connect', 'Install', 'Moves']])
  assert.deepEqual(docs.pages.map(p => p.url), ['/', '/start/quickstart', '/other/stays', '/start/connect', '/router/install', '/other/moves'])
  assert.equal(neighbours(tree, docs.pages[3]).prev.url, '/other/stays')
  assert.equal(groupOf(tree, docs.pages[3]), 'Router')
  assert.equal(searchAttributes(docs, docs.pages[3])['data-pagefind-meta'], 'group:Router')
  assert.deepEqual(tree.errors, [])
  assert.deepEqual(tree.warnings, ['docs/router/meta.json lists "/not/written", which does not exist yet'])
})

test('a page listed twice, or listed from another tab, is an error', () => {
  const tree = buildTree([
    meta('docs/meta.json', { pages: ['index', 'a', '/b/one', '/learn'] }),
    page('docs/index.mdx', 'Home'),
    meta('docs/a/meta.json', { pages: ['two', '/b/one'] }),
    page('docs/a/two.mdx', 'Two'),
    page('docs/b/one.mdx', 'One'),
    page('learn/index.mdx', 'Learn'),
  ])
  assert.deepEqual(tree.errors, ['content/docs/meta.json lists "/learn", which is in another tab', 'content/docs/b/one.mdx is listed twice in meta.json files'])
})

test('empty folders do not render a group', () => {
  const tree = buildTree([
    meta('docs/meta.json', { pages: ['index', 'admin'] }),
    page('docs/index.mdx', 'Introduction'),
    meta('docs/admin/meta.json', { title: 'Admin', pages: ['people'] }),
  ])
  assert.deepEqual(titles(tree.tabs[0].children), ['Introduction'])
})

test('pages left out of meta.json warn', () => {
  const tree = buildTree([
    meta('docs/meta.json', { pages: ['index'] }),
    page('docs/index.mdx', 'Introduction'),
    page('docs/stray.mdx', 'Stray'),
  ])
  assert.ok(tree.warnings.some(w => w.includes('docs/stray.mdx')))
})

test('title and description are required', () => {
  const tree = buildTree([
    page('docs/index.mdx', 'Introduction', ''),
    { path: 'docs/other.mdx', frontmatter: { description: 'x' } },
  ])
  assert.ok(tree.errors.some(e => e.includes('docs/index.mdx') && e.includes('description')))
  assert.ok(tree.errors.some(e => e.includes('docs/other.mdx') && e.includes('title')))
})

test('a folder without meta.json lists index first, then the rest', () => {
  const tree = buildTree([
    page('use-cases/zeta.mdx', 'Zeta'),
    page('use-cases/alpha.mdx', 'Alpha'),
    page('use-cases/index.mdx', 'All Use Cases'),
  ])
  const tab = tree.tabs.find(t => t.id === 'use-cases')
  assert.deepEqual(titles(tab.children), ['All Use Cases', 'Alpha', 'Zeta'])
  assert.equal(tab.pages[0].url, '/use-cases')
})

test('previous and next follow the tab order and stop at its ends', () => {
  const tree = buildTree([
    meta('docs/meta.json', { pages: ['index', 'a', 'b'] }),
    page('docs/index.mdx', 'Introduction'),
    page('docs/a.mdx', 'A'),
    page('docs/b.mdx', 'B'),
    page('learn/index.mdx', 'Learn'),
  ])
  const [intro, a, b] = tree.tabs[0].pages
  assert.deepEqual(neighbours(tree, intro), { prev: null, next: a })
  assert.equal(neighbours(tree, a).prev, intro)
  assert.equal(neighbours(tree, b).next, null)
})

test('frontmatter is read from YAML', () => {
  assert.deepEqual(readFrontmatter('---\ntitle: Quickstart\ndescription: Send a request.\n---\n\nBody'), { title: 'Quickstart', description: 'Send a request.' })
  assert.deepEqual(readFrontmatter('No frontmatter'), {})
})
