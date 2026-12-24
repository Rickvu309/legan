import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import rules from '../../server/src/modules/identity/address.json' with { type: 'json' }
import * as server from '../../server/src/modules/identity/testing/address.ts'
import { PAGES } from '../scripts/product-pages.mjs'
import { SLUG_MAX, SLUG_MIN, safeNext, slugFromName, slugShaped } from '../../app/src/lib/address.ts'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(site, '..')
const reserved = new Set(rules.reserved)
const unreserved = names => [...new Set(names)].filter(name => slugShaped(name) && !reserved.has(name)).sort()

function workerPaths(source) {
  const quoted = [...source.matchAll(/['"`]\/([^/'"`?#\s]*)/g)].map(match => match[1])
  const patterns = [...source.matchAll(/\/\^\\\/([a-z0-9-]+)/g)].map(match => match[1])
  return [...quoted, ...patterns].filter(Boolean)
}

test('the sign-in page makes the same address as the server for every shared vector', () => {
  for (const [name, email, expected] of rules.vectors) {
    assert.equal(slugFromName(name, email), expected, `${name} / ${email}`)
    assert.equal(server.slugFromName(name, email), expected, `${name} / ${email} on the server`)
  }
})

test('the sign-in page and the server agree on odd names too', () => {
  const pieces = ['Đ', 'đ', 'ă', 'Ơ', 'ư', 'ệ', ' ', '-', '_', '.', 'A', 'z', '9', '🙂', '株', 'ß', 'ø', 'İ', '́', 'é']
  for (let i = 0; i < 2000; i++) {
    const name = Array.from({ length: (i % 40) + 1 }, (_, j) => pieces[(i * 7 + j * 13) % pieces.length]).join('')
    assert.equal(slugFromName(name, 'a@b-c.vn'), server.slugFromName(name, 'a@b-c.vn'), JSON.stringify(name))
  }
  assert.equal(SLUG_MIN, rules.minLength)
  assert.equal(SLUG_MAX, rules.maxLength)
  assert.equal(SLUG_MIN, server.SLUG_MIN)
  assert.equal(SLUG_MAX, server.SLUG_MAX)
})

test('a slug has the same shape on both sides', () => {
  for (const slug of ['abc', 'a-b', 'a'.repeat(32), 'a'.repeat(33), 'ab', '-ab', 'ab-', 'a_b', 'a.b', 'ABC', 'abc def', '', 'x1-2-3']) {
    assert.equal(slugShaped(slug), server.checkSlug(slug) !== 'slug_invalid', slug)
  }
})

test('every top-level path the Worker answers itself is reserved', () => {
  const sources = readdirSync(join(site, 'worker')).filter(file => file.endsWith('.js') && !file.endsWith('.test.js'))
  const names = sources.flatMap(file => workerPaths(readFileSync(join(site, 'worker', file), 'utf8')))
  assert.ok(names.includes('api') && names.includes('runner') && names.includes('login'), 'the Worker source could not be read')
  assert.deepEqual(unreserved(names), [], 'add these to reserved in server/src/modules/identity/address.json with a release migration')
})

test('every top-level file and folder the built site serves is reserved or cannot be a slug', () => {
  const names = ['index', '404', 'favicon', 'fonts', 'assets', 'install', 'runner', ...Object.values(PAGES).map(({ path }) => path.slice(1))]
  if (existsSync(join(site, 'dist'))) names.push(...readdirSync(join(site, 'dist')).map(name => name.replace(/\.html$/, '')))
  assert.deepEqual(unreserved(names), [], 'add these to reserved in server/src/modules/identity/address.json with a release migration')
})

test('every first segment of an app page is reserved, so no workspace reads like a page', () => {
  const routes = JSON.parse(execFileSync(process.execPath, [join(root, 'cli/legan-ds.js'), 'routes', '--json', '--root', root], { encoding: 'utf8' }))
  const names = routes.map(route => route.path.split('/')[1])
  assert.ok(names.includes('settings') && names.includes('inbox'), 'the app routes could not be read')
  assert.deepEqual(unreserved(names), [], 'add these to reserved in server/src/modules/identity/address.json with a release migration')
})

test('names a product never hands out are reserved, and the list stays sorted', () => {
  for (const name of ['admin', 'support', 'help', 'www', 'design', 'docs', 'status', 'legan', 'security', 'abuse', 'postmaster', 'billing', 'pricing', 'blog', 'mail', 'api', 'settings']) {
    assert.ok(reserved.has(name), name)
  }
  assert.deepEqual([...rules.reserved].sort(), rules.reserved, 'keep the reserved list sorted')
})

test('a next address after sign-in stays on this site', () => {
  const origin = 'https://legan.app'
  assert.equal(safeNext('/acme/projects?tab=a#/projects', origin), '/acme/projects?tab=a#/projects')
  assert.equal(safeNext('/app/#/inbox', origin), '/app/#/inbox')
  for (const bad of ['//evil.example/x', '/\\evil.example', 'https://evil.example/acme', 'acme', '/login', '/login?next=/acme', '/a', '/.well-known/x', '', null, '/%2F%2Fevil.example']) {
    assert.equal(safeNext(bad, origin), null, String(bad))
  }
})
