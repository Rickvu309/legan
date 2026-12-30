import assert from 'node:assert/strict'
import { test } from 'node:test'
import { documentSharing } from './documentSharing.ts'
import { sharingBase } from './sharingBase.ts'

const scope = { workspace: 'workspace', collection: 'documents', id: 'doc' }
const fields = { owner: 'o', access: undefined, draft: undefined, visibility: undefined, team: undefined, project: undefined }
const row = (rev: number, data: Record<string, unknown> = fields) => ({ ...scope, rev, deleted: false, data })
const locked = { ...row(4), workspaceOwner: 'o' }
const grant = { person: 'p', role: 'Can edit' }
const editor = { person: 'e', workspaceOwner: 'o', role: 'Can edit', guest: false, members: new Set(['o', 'p', 'e']) } as const

test('the locked revision supplies only sharing fields and preserves absent values', () => {
  const current = { ...locked, data: { ...fields, team: null, draft: false, visibility: 'Restricted', body: ['text'] } }
  assert.deepEqual(sharingBase(current, 4, [], []), { data: { owner: 'o', team: null, draft: false, visibility: 'Restricted' }, intervening: [] })
  assert.equal(sharingBase(current, 4, [row(4)], []), null)
})

test('a base can precede or follow the boundary between committed and pending revisions', () => {
  const base = row(1, { ...fields, project: 'p', visibility: 'Studio', title: 'text' })
  const addition = row(2, { owner: 'o', access: [grant] })
  const removal = row(3, { owner: 'o', access: undefined })
  const chain = [base, addition, removal]
  for (let split = 0; split <= chain.length; split++) {
    assert.deepEqual(sharingBase(locked, 1, chain.slice(0, split), chain.slice(split)), {
      data: { owner: 'o', project: 'p', visibility: 'Studio' },
      intervening: [addition.data, removal.data],
    })
  }
  assert.deepEqual(sharingBase(locked, 3, [], [row(3)]), { data: { owner: 'o' }, intervening: [] })
})

test('only positive safe document revisions form a base', () => {
  for (const rev of [undefined, null, '3', 0, -1, 2.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 5]) {
    assert.equal(sharingBase(locked, rev, [row(3)], []), null)
  }
  for (const rev of [0, -1, 4.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(sharingBase({ ...locked, rev }, rev, [], []), null)
  }
  assert.equal(sharingBase({ ...locked, rev: Number.MAX_SAFE_INTEGER }, 1, [row(1)], []), null)
})

test('the full history belongs to one live document in one workspace', () => {
  for (const change of [{ workspace: 'elsewhere' }, { collection: 'issues' }, { id: 'another' }, { deleted: true }, { data: null }]) {
    const changed = { ...row(3), ...change }
    assert.equal(sharingBase(locked, 2, [row(2), changed], []), null)
    assert.equal(sharingBase(locked, 2, [row(2)], [changed]), null)
  }
  for (const change of [{ workspace: '' }, { collection: 'issues' }, { id: '' }, { deleted: true }, { data: null }]) {
    assert.equal(sharingBase({ ...locked, ...change }, 4, [], []), null)
  }
})

test('each revision is present exactly once in write order including deletion and recreation', () => {
  for (const revisions of [[], [2, 3], [1, 3], [1, 2], [1, 2, 2], [1, 3, 2], [1, 2, 3, 4]]) {
    assert.equal(sharingBase(locked, 1, revisions.map(rev => row(rev)), []), null)
  }
  assert.equal(sharingBase(locked, 1, [row(1), row(2)], [row(2)]), null)
  assert.equal(sharingBase(locked, 1, [row(1)], [{ ...row(2), deleted: true }, row(3)]), null)
})

test('only complete, valid projections count as evidence', () => {
  for (const data of [{ owner: 'o' }, { access: undefined }, { ...fields, access: null }, { ...fields, access: [grant, grant] }, { ...fields, access: [{ ...grant, role: 'Owner' }] }]) {
    assert.equal(sharingBase(locked, 3, [row(3, data)], []), null)
    assert.equal(sharingBase(locked, 2, [row(2), row(3, data)], []), null)
  }
  assert.equal(sharingBase(locked, 3, [row(3, { owner: 'o', access: undefined })], []), null)
})

test('intervening grants require a fresh decision after removal', () => {
  for (const entry of [grant, { email: 'A@x.test', role: 'Can view' }]) {
    const sent = { access: ['email' in entry ? { ...entry, email: 'a@x.test' } : entry] }
    const history = [row(1), row(2, { ...fields, access: [entry] }), row(3)]
    const base = sharingBase(locked, 1, history, [])
    assert.deepEqual(documentSharing(fields, base, sent, editor), { status: 'conflict', reason: 'recipient_changed' })
    assert.deepEqual(documentSharing(fields, base, sent, { ...editor, role: null }), { status: 'refused' })
    assert.equal(documentSharing(fields, sharingBase(locked, 4, [], []), sent, editor).status, 'write')
    assert.equal(documentSharing(fields, sharingBase(locked, 1, [row(1)], []), sent, editor).status, 'conflict')
  }
})
