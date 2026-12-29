import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decode, segments, toHit } from '../src/search/results.ts'
import { searchAttributes } from '../src/search/attributes.ts'
import { createSearch, stepFilter } from '../src/search/ask.ts'

test('segments split an excerpt into plain and highlighted parts', () => {
  assert.deepEqual(segments('Send <mark>work</mark> by email &amp; <mark>Telegram</mark>.'), [
    { text: 'Send ', mark: false },
    { text: 'work', mark: true },
    { text: ' by email & ', mark: false },
    { text: 'Telegram', mark: true },
    { text: '.', mark: false },
  ])
})

test('segments keep escaped text as text and never return empty parts', () => {
  assert.deepEqual(segments('<mark>Run</mark>s &lt;script&gt;'), [
    { text: 'Run', mark: true },
    { text: 's <script>', mark: false },
  ])
  assert.deepEqual(segments(''), [])
})

test('decode handles named and numeric entities', () => {
  assert.equal(decode('It&#39;s &quot;on&quot; &#x2014; ok &unknown;'), 'It\'s "on" \u2014 ok &unknown;')
})

const data = {
  url: '/product/work/',
  excerpt: 'Open <mark>Work</mark> to see requests.',
  meta: { title: 'Work', group: 'Product' },
  filters: { tab: ['Docs'] },
  sub_results: [
    { title: 'Work', url: '/product/work/', excerpt: 'Open <mark>Work</mark> to see requests.' },
    { title: 'Filter the list', url: '/product/work/#filter-the-list', excerpt: 'Filter <mark>work</mark> by label.', anchor: { element: 'h2', id: 'filter-the-list' } },
    { title: 'Sort', url: '/product/work/#sort', excerpt: 'Sort <mark>work</mark>.', anchor: { element: 'h2', id: 'sort' } },
  ],
}

test('retry loads search again and finds the same words in the same tab', async () => {
  const loads = []
  const guide = createSearch(async url => {
    loads.push(url)
    if (loads.length === 1) throw new Error('offline')
    return {
      options: async () => {},
      init: async () => {},
      search: async (words, options) => {
        assert.equal(words, 'open work')
        assert.deepEqual(options.filters, { tab: 'Docs' })
        return { results: [{ data: async () => data }] }
      },
    }
  })
  const ask = () => guide.ask('open work', 'Docs')
  await assert.rejects(ask(), /offline/)
  assert.deepEqual(await ask(), [toHit(data)])
  await guide.load()
  assert.equal(loads.length, 2)
  assert.notEqual(loads[0], loads[1])
})

test('arrows wrap through the search filters and Home and End choose the ends', () => {
  assert.equal(stepFilter('All', 'ArrowLeft'), 'Use Cases')
  assert.equal(stepFilter('Use Cases', 'ArrowRight'), 'All')
  assert.equal(stepFilter('Docs', 'ArrowDown'), 'Learn')
  assert.equal(stepFilter('Learn', 'ArrowUp'), 'Docs')
  assert.equal(stepFilter('Docs', 'Home'), 'All')
  assert.equal(stepFilter('Docs', 'End'), 'Use Cases')
  assert.equal(stepFilter('Docs', 'ArrowLeft', true), 'Learn')
  assert.equal(stepFilter('Docs', 'ArrowRight', true), 'All')
  assert.equal(stepFilter('Docs', 'Tab'), undefined)
})

test('a result maps to a breadcrumb, a title and heading sections', () => {
  assert.deepEqual(toHit(data), {
    url: '/product/work',
    title: 'Work',
    crumbs: ['Docs', 'Product'],
    excerpt: [],
    sections: [
      { url: '/product/work#filter-the-list', title: 'Filter the list', excerpt: [{ text: 'Filter ', mark: false }, { text: 'work', mark: true }, { text: ' by label.', mark: false }] },
      { url: '/product/work#sort', title: 'Sort', excerpt: [{ text: 'Sort ', mark: false }, { text: 'work', mark: true }, { text: '.', mark: false }] },
    ],
  })
})

test('a result without heading matches shows the page excerpt and caps sections', () => {
  const hit = toHit({ ...data, url: '/', meta: { title: 'Introduction' }, sub_results: [data.sub_results[0]] })
  assert.equal(hit.url, '/')
  assert.deepEqual(hit.crumbs, ['Docs'])
  assert.equal(hit.sections.length, 0)
  assert.equal(hit.excerpt.find(part => part.mark)?.text, 'Work')
  assert.equal(toHit(data, 1).sections.length, 1)
})

test('the article carries the body marker, the tab filter and the group', () => {
  const work = { type: 'page', tab: 'docs', file: 'docs/product/work.mdx', url: '/product/work', title: 'Work', description: '' }
  const home = { type: 'page', tab: 'docs', file: 'docs/index.mdx', url: '/', title: 'Introduction', description: '' }
  const tab = { id: 'docs', label: 'Docs', base: '/', pages: [home, work], children: [home, { type: 'folder', name: 'product', title: 'Product', depth: 0, children: [{ type: 'folder', name: 'more', title: 'More', depth: 1, children: [work] }] }] }
  assert.deepEqual(searchAttributes(tab, work), { 'data-pagefind-body': '', 'data-pagefind-filter': 'tab:Docs', 'data-pagefind-meta': 'group:Product' })
  assert.deepEqual(searchAttributes(tab, home), { 'data-pagefind-body': '', 'data-pagefind-filter': 'tab:Docs' })
})
