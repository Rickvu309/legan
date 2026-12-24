import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { EVERYTHING, markGaps, pagesFor, PUBLISHED, withLegalTag } from './published.mjs'

const pages = [
  { file: 'index.html', path: '/', unless: 'home', html: () => 'the present page' },
  { file: 'index.html', path: '/', when: 'home', html: () => 'the new page' },
  { file: 'privacy.html', path: '/privacy', when: 'legal', html: ({ home }) => `privacy, home ${home}` },
]
const shown = (published, options) => pagesFor(pages, published, options).map(({ file, html }) => [file, html])

test('one line opens a page and the same line takes it back', () => {
  assert.deepEqual(shown({ home: false, legal: false }), [['index.html', 'the present page']])
  assert.deepEqual(shown({ home: true, legal: true }), [['index.html', 'the new page'], ['privacy.html', 'privacy, home true']])
})

test('a published page with an unfilled place stops the build, and only a draft may show it', () => {
  const gap = [{ file: 'terms.html', when: 'legal', html: () => 'You must be [OWNER AND LAWYER: age] years old, for [LEG-373: days].' }]
  assert.throws(() => pagesFor(gap, { legal: true }), /terms\.html is published with 2 unfilled: \[OWNER AND LAWYER: age\]/)
  assert.deepEqual(pagesFor(gap, { legal: false }), [])
  assert.equal(pagesFor(gap, { legal: true }, { draft: true }).length, 1)
  assert.equal(markGaps('on [OWNER: date].'), 'on <mark>[OWNER: date]</mark>.')
})

test('a page that waits for a name nobody publishes, or shares a file with another, stops the build', () => {
  assert.throws(() => pagesFor([{ file: 'a.html', when: 'legel', html: () => '' }], { legal: true }), /does not say whether "legel" is published/)
  assert.throws(() => pagesFor([{ file: 'a.html', html: () => '' }, { file: 'a.html', html: () => '' }], {}), /Two pages want to be a\.html/)
})

test('only the sign-in page is told that Privacy and Terms are open, and only while they are', () => {
  const html = '<head>\n  <title>Legan</title>\n</head>'
  assert.equal(withLegalTag('login.html', html, { legal: true }), '<head>\n  <title>Legan</title>\n  <meta name="legan-legal" content="on">\n</head>')
  assert.equal(withLegalTag('login.html', html, { legal: false }), html)
  for (const page of ['index.html', 'choose.html']) assert.equal(withLegalTag(page, html, { legal: true }), html)
})

test('the check build opens everything, and no Worker ships it', () => {
  assert.deepEqual(Object.keys(EVERYTHING), Object.keys(PUBLISHED))
  assert.ok(Object.values(EVERYTHING).every(open => open === true))
  const folder = config => JSON.parse(readFileSync(join(import.meta.dirname, '..', config), 'utf8')).assets.directory
  assert.deepEqual([folder('wrangler.jsonc'), folder('lab.wrangler.jsonc')], ['./dist', './dist-lab'])
})
