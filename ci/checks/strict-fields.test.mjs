import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { check, clientStrict, compareStrict, serverStrict } from './strict-fields.mjs'

const root = resolve(import.meta.dirname, '../..')

test('main passes', () => {
  assert.deepEqual(check({ root }), [])
})

test('parses client STRICT and server policy strictFields including trailing commas', () => {
  const client = clientStrict("export const STRICT = {\n  documents: ['slides', 'body'],\n}\n")
  const parsed = serverStrict(["const DOCS = 'documents'\nrecords.policy(DOCS, { owner: 'documents', strictFields: ['body', 'slides'], },)"])
  assert.deepEqual(compareStrict(client, parsed.strict, parsed.unresolved), [])
})

test('reports missing, mismatched, and unresolved strict fields', () => {
  assert.deepEqual(compareStrict({ documents: ['body'], notes: ['text'] }, { documents: ['body', 'slides'], issues: ['title'] }), [
    'STRICT.documents differs: client=[body] vs server=[body, slides]',
    'server declares strictFields for "issues" (title) missing from app/src/lib/remote/keys.ts',
    'app/src/lib/remote/keys.ts declares STRICT.notes (text) with no matching server policy',
  ])
  const bad = serverStrict(["records.policy(dynamicName(), { owner: 'x', strictFields: ['body'] })"])
  assert.equal(bad.unresolved.length, 1)
  assert.equal(serverStrict(["const opts = { owner: 'x', strictFields: ['body'] }\nrecords.policy('issues', opts)"]).unresolved.length, 1)
  assert.equal(serverStrict(["records.policy('issues', { owner: 'x', ...extra })"]).unresolved.length, 1)
})
