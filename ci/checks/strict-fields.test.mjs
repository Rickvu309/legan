import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { check, clientStrict, compareStrict, serverStrict } from './strict-fields.mjs'

const root = resolve(import.meta.dirname, '../..')

test('main passes', () => {
  assert.deepEqual(check({ root }), [])
})

test('parses client STRICT and server policy strictFields', () => {
  const client = clientStrict("export const STRICT = {\n  documents: ['slides', 'body'],\n}\n")
  const server = serverStrict(["const DOCS = 'documents'\nrecords.policy(DOCS, { owner: 'documents', strictFields: ['body', 'slides'] })"])
  assert.deepEqual(compareStrict(client, server), [])
})

test('reports missing or mismatched strict fields', () => {
  assert.deepEqual(compareStrict({ documents: ['body'], notes: ['text'] }, { documents: ['body', 'slides'], issues: ['title'] }), [
    'STRICT.documents differs: client=[body] vs server=[body, slides]',
    'server declares strictFields for "issues" (title) missing from app/src/lib/remote/keys.js',
    'app/src/lib/remote/keys.js declares STRICT.notes (text) with no matching server policy',
  ])
})
