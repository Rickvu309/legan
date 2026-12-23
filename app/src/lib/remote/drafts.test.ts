import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepDrafts } from './drafts.ts'
import { forgetDrafts } from './leave.ts'
import type { Data } from './records.ts'

type State = { [key: string]: unknown; issueDrafts?: Data; composerDrafts?: Data }

function memoryStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries))
  return {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: unknown) => map.set(k, String(v)),
    removeItem: (k: string) => map.delete(k),
    dump: () => Object.fromEntries(map),
  }
}

function memoryStore(state: State = {}) {
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    update: (next: State | ((state: State) => State)) => { state = { ...state, ...(typeof next === 'function' ? next(state) : next) }; listeners.forEach(l => l()) },
    subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l) },
  }
}

const INSTANT = { set: (fn: () => void) => fn(), clear: () => {} }

function manualTimers() {
  const due = new Map<unknown, { fn: () => void; ms: number }>()
  let next = 1
  return {
    set: (fn: () => void, ms: number) => { due.set(next, { fn, ms }); return next++ },
    clear: (id: unknown) => due.delete(id),
    pending: () => [...due.values()],
    fire: () => { const all = [...due.values()]; due.clear(); all.forEach(t => t.fn()) },
  }
}

const FORM = { team: 'eng', title: 'Fix sign-in', description: '', links: [], subs: [] }
const saved = (storage: Pick<Storage, 'getItem'>) => JSON.parse(String(storage.getItem('legan.drafts.acct_1')))

test('drafts saved for this account come back into the store, and broken entries are dropped', () => {
  const storage = memoryStorage({
    'legan.drafts.acct_1': JSON.stringify({
      issueDrafts: { eng: FORM, ops: { team: 'ops', title: 7 } },
      composerDrafts: { 'comment:ENG-1': 'Looks good', 'reply:c1': 42, work: '  ' },
    }),
    'legan.drafts.acct_2': JSON.stringify({ composerDrafts: { work: 'not mine' } }),
  })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  assert.deepEqual(store.getState().issueDrafts, { eng: FORM })
  assert.deepEqual(store.getState().composerDrafts, { 'comment:ENG-1': 'Looks good' })
})

test('unreadable storage starts with no drafts', () => {
  const storage = memoryStorage({ 'legan.drafts.acct_1': '{not json' })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  assert.deepEqual(store.getState().composerDrafts, {})
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch' } }))
  assert.deepEqual(saved(storage), { composerDrafts: { work: 'Plan the launch' } })
})

test('typing saves the draft, and sending clears it and the key once nothing is left', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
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
  const counted = { ...storage, setItem: (k: string, v: unknown) => { writes++; storage.setItem(k, v) } }
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {}, issues: [] })
  keepDrafts({ store, storage: counted, account: 'acct_1', timers: INSTANT })
  store.update({ issues: [{ id: 'ENG-1' }] })
  assert.equal(writes, 0)
})

test('two tabs typing in different boxes keep both drafts', () => {
  const storage = memoryStorage()
  const first = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const second = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store: first, storage, account: 'acct_1', timers: INSTANT })
  keepDrafts({ store: second, storage, account: 'acct_1', timers: INSTANT })
  first.update({ composerDrafts: { 'comment:ENG-1': 'First tab' } })
  second.update({ composerDrafts: { 'comment:ENG-2': 'Second tab' } })
  first.update({ composerDrafts: { 'comment:ENG-1': 'First tab, more' } })
  assert.deepEqual(saved(storage).composerDrafts, { 'comment:ENG-2': 'Second tab', 'comment:ENG-1': 'First tab, more' })
})

test('only the 50 most recently changed boxes are kept', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  for (let i = 0; i < 55; i++) store.update(s => ({ composerDrafts: { ...s.composerDrafts, [`comment:ENG-${i}`]: `Note ${i}` } }))
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, 'comment:ENG-0': 'Note 0, edited' } }))
  const kept = Object.keys(saved(storage).composerDrafts)
  assert.equal(kept.length, 50)
  assert.equal(kept.at(-1), 'comment:ENG-0')
  assert.ok(!kept.includes('comment:ENG-1'))
})

test('an unsent message is never the draft that is pushed out, however many others are typed', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, 'start:ses-1': 'The first message', 'session:ses-2:unsent': 'A reply' } }))
  for (let i = 0; i < 60; i++) store.update(s => ({ composerDrafts: { ...s.composerDrafts, [`comment:ENG-${i}`]: `Note ${i}` } }))
  const kept = Object.keys(saved(storage).composerDrafts)
  assert.deepEqual(kept.slice(0, 2), ['start:ses-1', 'session:ses-2:unsent'])
  assert.equal(kept.length, 52)
  assert.deepEqual([kept[2], kept.at(-1)], ['comment:ENG-10', 'comment:ENG-59'])
})

test('text that another page writes over from an old copy is stored again, but not what was cleared or written long ago', t => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const heard = new Map<string, (event: Event) => void>()
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  keepDrafts({ store, storage, account: 'acct_1', delay: 0, timers: { set: fn => { queueMicrotask(fn); return null }, clear() {} }, page: { addEventListener: (type, fn) => { heard.set(type, fn) } } })
  const over = async (key = 'legan.drafts.acct_1') => {
    storage.setItem('legan.drafts.acct_1', '{"composerDrafts":{"comment:other":"theirs"}}')
    heard.get('storage')!({ key } as StorageEvent)
    await Promise.resolve()
    return Object.keys(saved(storage).composerDrafts)
  }
  const type = async (id: string, text: string) => { store.update(s => ({ composerDrafts: { ...s.composerDrafts, [id]: text } })); await Promise.resolve() }
  return (async () => {
    await type('work', 'typed')
    assert.deepEqual(await over('legan.drafts.acct_2'), ['comment:other'])
    assert.deepEqual(await over(), ['comment:other', 'work'])
    await type('work', '')
    assert.deepEqual(await over(), ['comment:other'])
    await type('work', 'typed again')
    t.mock.timers.setTime(9000)
    assert.deepEqual(await over(), ['comment:other'])
  })()
})

test('with no storage, drafts stay in memory only', () => {
  const store = memoryStore({ issueDrafts: {}, composerDrafts: { work: 'Keep me' } })
  const stop = keepDrafts({ store, storage: null, account: 'acct_1' })
  assert.equal(typeof stop, 'function')
  assert.deepEqual(store.getState().composerDrafts, { work: 'Keep me' })
})

test('forgetting removes the drafts of the named account and the lists that belong to none, and nothing else', () => {
  const others = { 'legan.drafts.acct_10': '{}', 'legan.drafts.changes.acct_10.t': '{}', 'legan.drafts.documents.acct_10': '{}', 'legan.sidebar.width': '240' }
  const storage = memoryStorage({ ...others, 'legan.drafts.acct_1': '{}', 'legan.drafts.changes.acct_1.t': '{}', 'legan.drafts.documents.acct_1': '{}', 'legan.drafts.back': '[]', 'legan.drafts.sent': '[]' })
  forgetDrafts(storage, 'acct_1')
  const { 'legan.left.acct_1': mark, ...rest } = storage.dump()
  assert.deepEqual([rest, Date.now() - Number(mark) < 1000], [others, true])
})

test('typing fast writes storage once, 300ms after the last batch starts', () => {
  const storage = memoryStorage()
  let writes = 0
  const counted = { ...storage, setItem: (k: string, v: unknown) => { writes++; storage.setItem(k, v) } }
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const timers = manualTimers()
  keepDrafts({ store, storage: counted, account: 'acct_1', timers, page: new EventTarget() })
  for (let i = 1; i <= 50; i++) store.update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'x'.repeat(i) } }))
  assert.equal(writes, 0)
  assert.deepEqual(timers.pending().map(t => t.ms), [300])
  timers.fire()
  assert.equal(writes, 1)
  assert.equal(saved(storage).composerDrafts.work, 'x'.repeat(50))
})

test('leaving the page writes the last draft at once', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const timers = manualTimers()
  const page = new EventTarget()
  keepDrafts({ store, storage, account: 'acct_1', timers, page })
  store.update({ composerDrafts: { work: 'Plan the launch' } })
  assert.equal(storage.getItem('legan.drafts.acct_1'), null)
  page.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(saved(storage), { composerDrafts: { work: 'Plan the launch' } })
  assert.deepEqual(timers.pending(), [])
  store.update({ composerDrafts: { work: 'Plan the launch, then the FAQ' } })
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(saved(storage).composerDrafts.work, 'Plan the launch, then the FAQ')
})

test('forgetting drafts cancels a write that is still waiting', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const timers = manualTimers()
  keepDrafts({ store, storage, account: 'acct_1', timers, page: new EventTarget() })
  store.update({ composerDrafts: { work: 'Typed just before Log out' } })
  forgetDrafts(storage, 'acct_1')
  timers.fire()
  store.update({ composerDrafts: { work: 'Typed after' } })
  timers.fire()
  assert.equal(storage.getItem('legan.drafts.acct_1'), null)
})
