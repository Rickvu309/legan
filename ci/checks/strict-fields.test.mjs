import assert from 'node:assert/strict'
import test from 'node:test'
import { localScans } from '../clean-files.mjs'
import { repo } from './fixtures/repo.mjs'
import { check, clientStrict, compareStrict, serverStrict } from './strict-fields.mjs'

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

test('escaped policy names resolve collection constants from sibling files before or after the call', () => {
  const policy = String.raw`records.po\u006cicy(DOCS, { 'strict\x46ields': ['body'] })`
  for (const files of [[policy, "const DOCS = 'documents'"], ["const DOCS = 'documents'", policy]]) {
    const parsed = serverStrict([files, ["records.policy('notes', { strictFields: ['text'] })"]])
    assert.deepEqual(parsed, { strict: { documents: ['body'], notes: ['text'] }, unresolved: [] })
  }
  assert.equal(serverStrict([[policy], ["const DOCS = 'documents'"]]).unresolved.length, 1)
})

test('a policy without a strictFields literal still rejects hidden options in an escaped call', () => {
  const parsed = serverStrict([String.raw`records.\u{70}olicy('docs', { ...unknown })`])
  assert.match(parsed.unresolved[0], /object spread/)
})

test('caches clean strict-fields comparisons and invalidates when client or server changes', t => {
  const files = repo({
    'app/src/lib/remote/keys.ts': "export const STRICT = { documents: ['body'] }\n",
    'server/src/modules/documents/index.ts': "records.policy('documents', { strictFields: ['body'] })\n",
  })
  t.after(files.cleanup)
  const run = () => {
    const cache = localScans(files.root, { LEGAN_REUSE_SCANS: '1' })
    const out = check({ root: files.root, cache })
    cache.save()
    return out
  }
  assert.deepEqual(run(), [])
  assert.deepEqual(run(), [])
  files.write('server/src/modules/documents/index.ts', "records.policy('documents', { strictFields: ['body', 'slides'] })\n")
  assert.equal(run().length, 1)
})
