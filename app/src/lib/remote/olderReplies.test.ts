import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../store.ts'
import { ownerOf, readDrafts, writeDraft } from './drafts.ts'
import { forgetDrafts, namedDrafts, sweepDrafts, unsavedIn } from './leave.ts'
import { textLeft } from './leftText.ts'

function memoryStorage() {
  const box = new Map<string, string>()
  return {
    get length() { return box.size },
    key: (i: number) => [...box.keys()][i] ?? null,
    getItem: (key: string) => box.get(key) ?? null,
    setItem: (key: string, text: string) => { box.set(key, text) },
    removeItem: (key: string) => { box.delete(key) },
  }
}

const TODAY = 'session:ses-1:unsent'
const OLDER = 'session:ses-1:kept-req-1:unsent'
const KEYS = [TODAY, OLDER]
const words = (text: string) => JSON.stringify({ requestId: 'req-1', text, quote: null, at: '2026-12-25T10:00:00.000Z', with: { documentId: null, sources: ['doc-1'], files: [{ fileId: 'file-1', name: 'stock.csv' }] }, reason: null })
const device = (accounts: string[]) => {
  const storage = memoryStorage()
  for (const account of accounts) for (const key of KEYS) writeDraft(storage, account, 'composerDrafts', key, words(`${account} ${key}`))
  return storage
}
const kept = (storage: ReturnType<typeof device>, account: string) => Object.keys(readDrafts(storage, account).composerDrafts!).toSorted()

test('logging out asks about every reply that wasn’t sent, the newest and the older ones', () => {
  const composerDrafts = Object.fromEntries(KEYS.map(key => [key, words('Hello')]))
  const left = unsavedIn({ composerDrafts } as unknown as AppState, { waiting: () => [] }, null, false)
  assert.deepEqual(left, [{ collection: 'messages', id: 'ses-1', stuck: true }, { collection: 'unsent', id: OLDER, stuck: true }])
  assert.deepEqual(namedDrafts({ composerDrafts }), left)
})

test('logging out takes every reply of that account from the device, and none of another account', async () => {
  const storage = device(['acct_1', 'acct_2'])
  forgetDrafts(storage, 'acct_1')
  await sweepDrafts(storage, 'acct_2', { query: async () => ({ held: [] }) } as unknown as LockManager, null)
  assert.deepEqual([kept(storage, 'acct_1'), kept(storage, 'acct_2')], [[], KEYS.toSorted()])
  assert.deepEqual(textLeft(storage, 'acct_1'), [])
})

test('text left on the device is read from every reply, and only from the account that is asked for', () => {
  const storage = device(['acct_1', 'acct_2'])
  const read = textLeft(storage, 'acct_1')
  assert.deepEqual(read.map(({ id }) => id).toSorted(), KEYS.toSorted())
  for (const { id, text } of read) assert.equal(text.split('\n')[0], `acct_1 ${id}`)
})

test('every reply belongs to the same product', () => {
  assert.deepEqual(KEYS.map(key => ownerOf(key)), ['task', 'task'])
})
