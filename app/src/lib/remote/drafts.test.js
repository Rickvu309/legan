import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forgetDrafts, keepDrafts } from './drafts.js'

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries))
  return {
    get length() { return map.size },
    key: i => [...map.keys()][i] ?? null,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    dump: () => Object.fromEntries(map),
  }
}

function memoryStore(state = {}) {
  const listeners = new Set()
  return {
    getState: () => state,
    update: next => { state = { ...state, ...(typeof next === 'function' ? next(state) : next) }; listeners.forEach(l => l()) },
    subscribe: l => { listeners.add(l); return () => listeners.delete(l) },
  }
}

const FORM = { team: 'eng', title: 'Fix sign-in', description: '', links: [], subs: [] }
const saved = storage => JSON.parse(storage.getItem('legan.drafts.acct_1'))

test('drafts saved for this account come back into the store, and broken entries are dropped', () => {
  const storage = memoryStorage({
    'legan.drafts.acct_1': JSON.stringify({
      issueDrafts: { eng: FORM, ops: { team: 'ops', title: 7 } },
      composerDrafts: { 'comment:ENG-1': 'Looks good', 'reply:c1': 42, work: '  ' },
    }),
    'legan.drafts.acct_2': JSON.stringify({ composerDrafts: { work: 'not mine' } }),
  })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1' })
  assert.deepEqual(store.getState().issueDrafts, { eng: FORM })
  assert.deepEqual(store.getState().composerDrafts, { 'comment:ENG-1': 'Looks good' })
})

test('unreadable storage starts with no drafts', () => {
  const storage = memoryStorage({ 'legan.drafts.acct_1': '{not json' })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1' })
  assert.deepEqual(store.getState().composerDrafts, {})
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch' } }))
  assert.deepEqual(saved(storage), { composerDrafts: { work: 'Plan the launch' } })
})

test('typing saves the draft, and sending clears it and the key once nothing is left', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1' })
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, 'session:s1': 'Also add tests' } }))
  store.update(s => ({ issueDrafts: { ...s.issueDrafts, eng: FORM } }))
  assert.deepEqual(saved(storage), { composerDrafts: { 'session:s1': 'Also add tests' }, issueDrafts: { eng: FORM } })
  store.update({ composerDrafts: {} })
  assert.deepEqual(saved(storage), { composerDrafts: {}, issueDrafts: { eng: FORM } })
  store.update({ issueDrafts: {} })
  assert.equal(storage.getItem('legan.drafts.acct_1'), null)
})

test('a change elsewhere in the store writes nothing', () => {
  const storage = memoryStorage()
  let writes = 0
  const counted = { ...storage, setItem: (k, v) => { writes++; storage.setItem(k, v) } }
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {}, issues: [] })
  keepDrafts({ store, storage: counted, account: 'acct_1' })
  store.update({ issues: [{ id: 'ENG-1' }] })
  assert.equal(writes, 0)
})

test('two tabs typing in different boxes keep both drafts', () => {
  const storage = memoryStorage()
  const first = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const second = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store: first, storage, account: 'acct_1' })
  keepDrafts({ store: second, storage, account: 'acct_1' })
  first.update({ composerDrafts: { 'comment:ENG-1': 'First tab' } })
  second.update({ composerDrafts: { 'comment:ENG-2': 'Second tab' } })
  first.update({ composerDrafts: { 'comment:ENG-1': 'First tab, more' } })
  assert.deepEqual(saved(storage).composerDrafts, { 'comment:ENG-2': 'Second tab', 'comment:ENG-1': 'First tab, more' })
})

test('only the 50 most recently changed boxes are kept', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1' })
  for (let i = 0; i < 55; i++) store.update(s => ({ composerDrafts: { ...s.composerDrafts, [`comment:ENG-${i}`]: `Note ${i}` } }))
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, 'comment:ENG-0': 'Note 0, edited' } }))
  const kept = Object.keys(saved(storage).composerDrafts)
  assert.equal(kept.length, 50)
  assert.equal(kept.at(-1), 'comment:ENG-0')
  assert.ok(!kept.includes('comment:ENG-1'))
})

test('with no storage, drafts stay in memory only', () => {
  const store = memoryStore({ issueDrafts: {}, composerDrafts: { work: 'Keep me' } })
  const stop = keepDrafts({ store, storage: null, account: 'acct_1' })
  assert.equal(typeof stop, 'function')
  assert.deepEqual(store.getState().composerDrafts, { work: 'Keep me' })
})

test('forgetting removes every account\'s drafts and nothing else', () => {
  const storage = memoryStorage({ 'legan.drafts.acct_1': '{}', 'legan.drafts.acct_2': '{}', 'legan.sidebar.width': '240' })
  forgetDrafts(storage)
  assert.deepEqual(storage.dump(), { 'legan.sidebar.width': '240' })
})
