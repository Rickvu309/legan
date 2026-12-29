import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type Tx } from '../../platform/index.ts'
import { fileLinksIn, noteLinked, type FileLinks } from './attaching.ts'
import type { Mutation, MutationResult } from './index.ts'

type Data = Record<string, unknown>

const workspace = newId('acct')
const reader = { workspace, person: newId('acct') }
const tx = {} as Tx
const file = (fileId: string) => ({ fileId, name: fileId })
const record = (collection: string, data: Data | null) => ({ mutationId: 'm', status: 'applied', seq: 1, record: { collection, id: 'r', data, rev: 1, deleted: !data } }) as MutationResult

async function asked(op: Mutation['op'], collection: string, before: Data | null, data: Data, { isOpen = true, deleted = false } = {}) {
  const links: FileLinks[] = []
  const rule = fileLinksIn(tx, reader, [{ mayLink: async (_tx, _reader, one) => links.push(one) > 0 && isOpen, linked: async () => {} }])
  const m = { mutationId: 'm', op, collection, id: 'r', data } as Mutation
  const ruled = await rule(m, { row: before && { data: deleted ? null : before, rev: 1, deleted }, last: async () => before, pending: [] })
  return ['m' in ruled ? 'goes on' : 'refused' in ruled ? ruled.refused : 'conflict', links] as const
}

test('a comment is asked about as its work item, with what it held before', async () => {
  const before = { issue: 'i', attach: [file('one')], replies: [] }
  const target = { kind: 'issue', id: 'i' }
  assert.deepEqual(await asked('patch', 'activity', before, { replies: [{ attach: [file('two')] }] }), ['goes on', [{ target, previous: ['one'], next: ['one', 'two'] }]])
  assert.deepEqual(await asked('patch', 'activity', before, { issue: 'other' }), ['goes on', [{ target: { ...target, id: 'other' }, previous: [], next: ['one'] }]])
  assert.deepEqual((await asked('put', 'activity', null, before, { isOpen: false }))[0], 'forbidden')
})

test('feedback and test results are asked about as themselves', async () => {
  assert.deepEqual(await asked('put', 'feedback', null, { files: [file('one')] }), ['goes on', [{ target: { kind: 'feedback', id: 'r' }, previous: [], next: ['one'] }]])
  assert.deepEqual(await asked('put', 'testResults', null, { files: [file('one')] }), ['goes on', [{ target: { kind: 'testResult', id: 'r' }, previous: [], next: ['one'] }]])
})

test('a change that leaves the files alone asks nothing, also where one of them names no file', async () => {
  const before = { title: 'One', files: [{ name: 'No id' }] }
  assert.deepEqual(await asked('patch', 'issues', before, { title: 'Two' }, { isOpen: false }), ['goes on', []])
  assert.deepEqual(await asked('put', 'issues', before, { ...before, title: 'Two' }, { isOpen: false }), ['goes on', []])
  assert.deepEqual(await asked('patch', 'issues', { files: [file('one')] }, { files: [file('one'), { name: 'No id' }] }), ['forbidden', []])
  assert.deepEqual(await asked('patch', 'issues', before, { files: [...before.files, file('one')] }), ['goes on', [{ target: { kind: 'issue', id: 'r' }, previous: [], next: ['one'] }]])
  assert.deepEqual(await asked('patch', 'teams', null, { files: [file('one')] }, { isOpen: false }), ['goes on', []])
})

test('a deleted record that is made again counts the files it had', async () => {
  const before = { files: [file('one')] }
  assert.deepEqual(await asked('put', 'issues', before, { files: [file('one'), file('two')] }, { deleted: true }), ['goes on', [{ target: { kind: 'issue', id: 'r' }, previous: ['one'], next: ['one', 'two'] }]])
})

test('what is applied notes each file once, and what is refused or deleted notes none', async () => {
  const noted: unknown[] = []
  const files = [{ mayLink: async () => true, linked: async (_tx: Tx, account: string, ids: readonly string[]) => void noted.push([account, ids]) }]
  await noteLinked(tx, workspace, files, [record('issues', { files: [file('one'), { name: 'No id' }] }), record('activity', { attach: [file('one'), file('two')] }), record('issues', null), record('teams', { files: [file('three')] }), { mutationId: 'm', status: 'refused', reason: 'forbidden', message: '' }])
  await noteLinked(tx, workspace, files, [record('issues', { title: 'One' })])
  assert.deepEqual(noted, [[workspace, ['one', 'two']]])
})
