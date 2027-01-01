import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writers } from './testing/writers.ts'

for (const role of ['member', 'owner'] as const) {
  test(`beside others the ${role} deletes their own personal document, and the bin keeps it after a reload`, async t => {
    const s = await writers(t)
    const person = s[role]
    const me = person === s.owner ? 'mv' : person
    const doc = { title: 'Mine', owner: me, access: [{ person: me, role: 'Owner' }], visibility: 'Only you', body: [] }
    const entry = { id: 'd-1', doc: { id: 'd-1', ...doc }, user: me, workspace: 'kestrelco', personal: true, time: Date.now(), children: [], projects: [], pin: -1, library: [] }
    await s.put('library', 'l-1', { id: 'l-1', doc: 'd-1', group: 'Templates' })
    assert.equal((await s.one(person, 'put', 'documents', 'd-1', doc)).status, 'applied')
    const results = await s.send(person, ['put', 'deletedDocuments', 'd-1', entry], ['delete', 'documents', 'd-1'], ['delete', 'library', 'l-1'])
    const after = await s.records.snapshot(s.owner, person)
    assert.deepEqual({
      answers: results.map(one => (one.status === 'refused' ? one.reason : one.status)),
      bin: await s.stored('d-1', 'deletedDocuments') !== null,
      binAfterReload: JSON.stringify(after).includes('deletedDocuments'),
      libraryRowGone: (await s.stored('l-1', 'library'))?.deleted,
    }, { answers: ['applied', 'applied', 'applied'], bin: true, binAfterReload: true, libraryRowGone: true })
  })
}
