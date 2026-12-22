import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { badIds, collectIds, describeUnknown, idsInMdx, isStoryId, localImports, mdxFiles, shotName, shotNames, unknownIds } from '../scripts/shots.mjs'

test('idsInMdx reads every Screenshot story id in any quote style', () => {
  const text = [
    '<Screenshot story="pages-settings--settings-members" alt="Members" />',
    "Text <Screenshot alt='Add computer' story='pages-add-computer--add-computer-waiting'/>",
    '<Screenshot',
    '  story={"pages-work--work"}',
    '  alt="Work"',
    '/>',
  ].join('\n')
  assert.deepEqual(idsInMdx(text), ['pages-settings--settings-members', 'pages-add-computer--add-computer-waiting', 'pages-work--work'])
})

test('idsInMdx skips fenced code blocks and other components', () => {
  const text = [
    '```mdx',
    '<Screenshot story="example--in-code" alt="x" />',
    '```',
    '<Card story="cards--not-a-shot" />',
    '<Screenshot story="pages-work--work" alt="Work" />',
  ].join('\n')
  assert.deepEqual(idsInMdx(text), ['pages-work--work'])
})

test('collectIds maps each id to the pages that use it, once per page', () => {
  const pages = {
    'a.mdx': '<Screenshot story="pages-work--work" /> <Screenshot story="pages-work--work" />',
    'b.mdx': '<Screenshot story="pages-work--work" /> <Screenshot story="pages-settings--settings-members" />',
  }
  const used = collectIds(Object.keys(pages), file => pages[file])
  assert.deepEqual([...used], [['pages-work--work', ['a.mdx', 'b.mdx']], ['pages-settings--settings-members', ['b.mdx']]])
})

test('mdxFiles finds .mdx files in nested folders, sorted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shots-test-'))
  try {
    mkdirSync(join(dir, 'docs', 'product'), { recursive: true })
    writeFileSync(join(dir, 'docs', 'product', 'work.mdx'), '')
    writeFileSync(join(dir, 'docs', 'index.mdx'), '')
    writeFileSync(join(dir, 'docs', 'meta.json'), '{}')
    assert.deepEqual(mdxFiles(dir), [join(dir, 'docs', 'index.mdx'), join(dir, 'docs', 'product', 'work.mdx')])
    assert.deepEqual(mdxFiles(join(dir, 'missing')), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('shot files are named <story-id>-<theme>.webp', () => {
  assert.equal(shotName('pages-settings--settings-members', 'light'), 'pages-settings--settings-members-light.webp')
  assert.deepEqual(shotNames('pages-work--work'), ['pages-work--work-light.webp', 'pages-work--work-dark.webp'])
  assert.throws(() => shotName('Pages/Work', 'light'), /Not a Storybook story id/)
  assert.throws(() => shotName('pages-work--work', 'sepia'), /Unknown theme/)
})

test('isStoryId accepts kebab-case title--export ids only', () => {
  assert.ok(isStoryId('pages-add-computer--add-computer-waiting'))
  for (const id of ['pages-work', 'Pages-work--work', 'pages-work--', '../x--y', 'pages work--work', '']) assert.ok(!isStoryId(id), id)
})

test('unknown and malformed ids are reported with the page that used them', () => {
  const used = new Map([['pages-work--work', ['/r/docs-site/content/docs/product/work.mdx']], ['pages-work--gone', ['/r/docs-site/content/docs/a.mdx']], ['pages-docs--docs', []], ['Bad Id', ['/r/x.mdx']]])
  const entries = { 'pages-work--work': { type: 'story' }, 'pages-docs--docs': { type: 'docs' } }
  const unknown = unknownIds(new Map([...used].filter(([id]) => isStoryId(id))), entries)
  assert.deepEqual(unknown.map(([id]) => id), ['pages-work--gone', 'pages-docs--docs'])
  assert.equal(describeUnknown(unknown, '/r'), '  pages-work--gone used in docs-site/content/docs/a.mdx\n  pages-docs--docs used in the command line')
  assert.deepEqual(badIds(used).map(([id]) => id), ['Bad Id'])
})

test('localImports follows relative imports and css, not packages', () => {
  const text = "import { a } from './a'\nimport '../b.css'\nexport { c } from './c'\nimport React from 'react'\nconst d = import('./d')\n@import url('./e.css');"
  assert.deepEqual(localImports(text), ['./a', '../b.css', './c', './d', './e.css'])
})

test('shots render from their own Storybook build with only the live app features', async () => {
  const { STORYBOOK, BUILD_ENV } = await import('../scripts/shots.mjs')
  assert.match(STORYBOOK, /[/\\]app[/\\]storybook-live$/)
  assert.deepEqual(BUILD_ENV, { VITE_LEGAN_LIVE_FEATURES: '1' })
})
