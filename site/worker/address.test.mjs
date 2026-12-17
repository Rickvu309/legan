import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import rules from '../../server/src/modules/identity/address.json' with { type: 'json' }
import * as server from '../../server/src/modules/identity/address.ts'
import { SLUG_MAX, SLUG_MIN, safeNext, slugFromName, slugShaped } from '../../app/src/lib/address.js'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')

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

test('every top-level file and folder the site serves is reserved or cannot be a slug', () => {
  const names = ['index', '404', 'login', 'favicon', 'fonts', 'assets', 'api', 'app']
  if (existsSync(join(site, 'dist'))) names.push(...readdirSync(join(site, 'dist')).map(name => name.replace(/\.html$/, '')))
  for (const name of names) {
    assert.ok(!slugShaped(name) || rules.reserved.includes(name), `${name} could be taken as a workspace address`)
  }
  for (const name of ['pricing', 'about', 'privacy', 'terms', 'docs', 'help', 'blog', 'changelog', 'security', 'contact', 'download', 'admin', 'legan', 'support', 'www', 'mail', 'status']) {
    assert.ok(rules.reserved.includes(name), name)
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
