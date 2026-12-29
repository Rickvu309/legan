import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const APP = fileURLToPath(new URL('..', import.meta.url))

const ENTRY = `
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CommandMenu } from './src/design-system/index.ts'
import { Search } from './src/pages/assist/Search.tsx'
export { update } from './src/lib/store.ts'
export const menu = items => renderToStaticMarkup(h(CommandMenu, { open: true, inline: true, items }))
export const search = query => renderToStaticMarkup(h(Search, { query }))
`

async function loadLists() {
  Object.assign(createRequire(import.meta.url)('react'), { useSyncExternalStore: (_, read) => read() })
  const cache = join(APP, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(join(cache, 'legan-long-lists-'))
  test.after(() => rmSync(dir, { recursive: true, force: true }))
  const outfile = join(dir, 'lists.mjs')
  await build({
    stdin: { contents: ENTRY, resolveDir: APP, loader: 'js' },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'silent', external: ['react', 'react-dom', 'react/*', 'react-dom/*'],
    jsx: 'automatic', loader: { '.js': 'jsx', '.css': 'empty', '.svg': 'text', '.png': 'empty', '.woff2': 'empty' },
    define: { 'import.meta.env': '{}' },
  })
  return import(pathToFileURL(outfile).href)
}

const lists = await loadLists()

const FEW = 100
const options = html => html.match(/<div[^>]* role="option"[^>]*>/g) ?? []
const rows = (count, make) => Array.from({ length: count }, (_, i) => make(i + 1))

test('a long command list draws only its first rows, and each says its place among all of them', () => {
  const drawn = options(lists.menu(rows(500, n => ({ id: `ADV-${n}`, label: `ADV-${n} Review the contract` }))))
  assert.ok(drawn.length > 0 && drawn.length < FEW, `${drawn.length} rows drawn`)
  drawn.forEach((row, i) => assert.match(row, new RegExp(`aria-setsize="500" aria-posinset="${i + 1}"`)))
  assert.match(drawn[0], /aria-selected="true"/)
})

test('a short command list draws every row', () => {
  assert.equal(options(lists.menu(rows(30, n => ({ id: `ADV-${n}`, label: `ADV-${n}` })))).length, 30)
})

const issue = n => ({ id: `ADV-${n}`, title: `Invoice ${n}`, team: 'mkt', status: 'todo', priority: 'none', creator: 'mv', labels: [], assignee: null })
const written = { id: 'terms', title: 'Terms', owner: 'mv', visibility: 'Workspace', body: [{ id: 'line', type: 'p', text: 'Invoice terms agreed with the client' }] }
const kept = {
  session: { me: 'mv' }, people: [], teams: [], agent: { name: 'Legan' }, settings: { features: {} }, recents: [], searchView: { done: true, filters: [], order: 'relevance' },
  projects: [], initiatives: [], reviews: [], runs: [], agentSessions: [],
}

test('a long search draws only its first results, also when one shows a line of its text', () => {
  lists.update({ ...kept, issues: rows(320, issue), documents: [written] })
  const drawn = options(lists.search({ q: 'Invoice' }))
  assert.ok(drawn.length > 0 && drawn.length < FEW, `${drawn.length} results drawn`)
  drawn.forEach((row, i) => assert.match(row, new RegExp(`aria-setsize="321" aria-posinset="${i + 1}"`)))
})

test('a short search draws every result', () => {
  lists.update({ ...kept, issues: rows(3, issue), documents: [written] })
  assert.equal(options(lists.search({ q: 'Invoice' })).length, 4)
})
