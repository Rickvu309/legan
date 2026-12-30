import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearOthers, clearSnapshots, markLeft, sweepLeft, unlessLeft } from './device.ts'

function copies() {
  const rows = new Set(['acct_1', 'acct_1~acct_2', 'acct_10', 'acct_10~acct_2'])
  const request = <T>(result: T) => {
    const req: { result: T; onsuccess?: () => void } = { result }
    queueMicrotask(() => req.onsuccess?.())
    return req
  }
  const store = { getAllKeys: () => request([...rows]), delete: (key: string) => rows.delete(key) }
  const db = {
    close() {},
    transaction() {
      const tx: { objectStore(): typeof store; oncomplete?: () => void } = { objectStore: () => store }
      setTimeout(() => tx.oncomplete?.(), 0)
      return tx
    },
  }
  return { rows, database: { open: () => request(db) } as unknown as IDBFactory }
}

test('starting a page keeps every copy of this person and drops only other people', async () => {
  const { rows, database } = copies()
  await clearOthers(database, 'acct_1')
  assert.deepEqual([...rows], ['acct_1', 'acct_1~acct_2'])
})

test('signing out removes joined copies too, while losing one membership removes only that copy', async () => {
  const { rows, database } = copies()
  await clearSnapshots(database, ['acct_10~acct_2'])
  assert.deepEqual([...rows], ['acct_1', 'acct_1~acct_2', 'acct_10'])
  await clearSnapshots(database, ['acct_1'])
  assert.deepEqual([...rows], ['acct_10'])
})

test('a page that closed before logout finished cannot write joined drafts and the next sweep clears them', async () => {
  const map = new Map(['legan.drafts.one.acct_1~acct_2.composerDrafts.bot', 'legan.drafts.documents.acct_1~acct_2.tab', 'legan.drafts.changes.acct_1~acct_2.tab', 'legan.drafts.acct_10~acct_2'].map(k => [k, 'draft']))
  const storage = {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
  }
  markLeft(storage, 'acct_1', true)
  assert.throws(() => unlessLeft(storage, 'acct_1~acct_2').setItem('legan.drafts.acct_1~acct_2', 'late'))
  await sweepLeft(storage, null, { query: async () => ({ held: [] }) }, null)
  assert.deepEqual([...map.keys()], ['legan.drafts.acct_10~acct_2', 'legan.left.acct_1'])
})

test('logout forgets both last choices for the person only', async () => {
  const map = new Map(['legan.choose.last.acct_1', 'legan.workspace.last.acct_1', 'legan.choose.last.acct_10', 'legan.workspace.last.acct_10'].map(k => [k, 'studio']))
  const storage = {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
  }
  markLeft(storage, 'acct_1', true)
  await sweepLeft(storage, null, { query: async () => ({ held: [] }) }, null)
  assert.deepEqual([...map.keys()], ['legan.choose.last.acct_10', 'legan.workspace.last.acct_10', 'legan.left.acct_1'])
})
