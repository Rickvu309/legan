import { textLeft } from './leftText.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VALID, draftedOn, hasAside, keepDrafts, moveOlder, readDrafts, storedDrafts } from './drafts.ts'
import type { DraftStorage } from './drafts.ts'
import { forgetDrafts, namedDrafts } from './leave.ts'
import { MOST_TEXT } from './stored.ts'
import { putBack, putBackAlone } from './takeover.ts'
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
const saved = (storage: DraftStorage) => readDrafts(storage, 'acct_1')
const own = (storage: ReturnType<typeof memoryStorage>) => Object.keys(storage.dump()).filter(key => key.startsWith('legan.drafts.'))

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

test('a test result that waits belongs to one account: a second one on the same browser never sees it, and it is there again for the first', () => {
  const storage = memoryStorage()
  const KEY = 'factory:result-unsent:run:case:tsr_1'
  const open = (account: string) => {
    const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
    return { store, close: keepDrafts({ store, storage, account, timers: INSTANT }) }
  }
  const mine = open('acct_1')
  mine.store.update(s => ({ composerDrafts: { ...s.composerDrafts, [KEY]: '{"result":{}}' } }))
  mine.close()
  const theirs = open('acct_2')
  assert.deepEqual([theirs.store.getState().composerDrafts, storedDrafts(storage, 'acct_2').composerDrafts], [{}, {}])
  theirs.store.update(s => ({ composerDrafts: { ...s.composerDrafts, 'factory:requirement:x': 'Theirs' } }))
  theirs.close()
  assert.deepEqual([storedDrafts(storage, 'acct_1').composerDrafts, open('acct_1').store.getState().composerDrafts], [{ [KEY]: '{"result":{}}' }, { [KEY]: '{"result":{}}' }])
})

test('unreadable storage starts with no drafts', () => {
  const storage = memoryStorage({ 'legan.drafts.acct_1': '{not json' })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  assert.deepEqual(store.getState().composerDrafts, {})
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Plan the launch' } }))
  assert.deepEqual(saved(storage), { composerDrafts: { work: 'Plan the launch' }, issueDrafts: {} })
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
  assert.deepEqual(own(storage), [])
})

test('a change elsewhere in the store writes nothing', () => {
  const storage = memoryStorage()
  let writes = 0
  const counted = { ...storage, get length() { return storage.length }, setItem: (k: string, v: unknown) => { writes++; storage.setItem(k, v) } }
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

test('no draft is ever pushed out by the number of others, however many there are', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const stop = keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  for (let i = 0; i < 1000; i++) store.update(s => ({ composerDrafts: { ...s.composerDrafts, [`comment:ENG-${i}`]: `Note ${i}` } }))
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, 'comment:ENG-0': 'Note 0, edited' } }))
  stop()
  const again = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store: again, storage, account: 'acct_1', timers: INSTANT })
  const kept = Object.entries(again.getState().composerDrafts!)
  assert.deepEqual([kept.length, again.getState().composerDrafts!['comment:ENG-1'], again.getState().composerDrafts!['comment:ENG-0']], [1000, 'Note 1', 'Note 0, edited'])
})

function smallStorage(limit: number) {
  const storage = memoryStorage()
  return { ...storage, get length() { return storage.length }, setItem: (key: string, value: string) => {
    const others = Object.entries(storage.dump()).reduce((sum, [name, text]) => sum + (name === key ? 0 : text.length), 0)
    if (others + value.length > limit) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
    storage.setItem(key, value)
  } }
}

test('when the device is full, only drafts nobody can send any more make room, and nothing is said', () => {
  const storage = smallStorage(200)
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  let said = 0
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT, useless: key => key === 'comment:DELETED-1', onFull: () => { said++ } })
  const type = (id: string, text: string) => store.update(s => ({ composerDrafts: { ...s.composerDrafts, [id]: text } }))
  type('comment:DELETED-1', 'x'.repeat(60))
  type('comment:ENG-1', 'y'.repeat(40))
  assert.deepEqual(Object.keys(saved(storage).composerDrafts), ['comment:DELETED-1', 'comment:ENG-1'])
  type('comment:ENG-2', 'z'.repeat(60))
  assert.deepEqual([Object.keys(saved(storage).composerDrafts), said], [['comment:ENG-1', 'comment:ENG-2'], 0])
})

function fullDevice(limit: number) {
  const storage = smallStorage(limit)
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const said: string[] = []
  const gone = ['comment:DELETED-1', 'factory:edit:feedback:gone-1', 'factory:edit:feedback:gone-2']
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT, useless: key => gone.includes(key), onFull: () => { said.push('full') } })
  const type = (id: string, text: string) => store.update(s => ({ composerDrafts: { ...s.composerDrafts, [id]: text } }))
  return { said, type, kept: () => Object.keys(saved(storage).composerDrafts).toSorted() }
}

test('on a full device the text of a deleted Factory record stays while removing the other drafts makes enough room', () => {
  const { said, type, kept } = fullDevice(300)
  type('factory:edit:feedback:gone-1', 'x'.repeat(60))
  type('comment:DELETED-1', 'y'.repeat(60))
  type('comment:ENG-1', 'z'.repeat(80))
  assert.deepEqual([kept(), said], [['comment:ENG-1', 'factory:edit:feedback:gone-1'], []])
})

test('when that is not enough, the text of a deleted Factory record makes room too, and no more of it than needed', () => {
  const { said, type, kept } = fullDevice(400)
  type('factory:edit:feedback:gone-1', 'x'.repeat(60))
  type('factory:edit:feedback:gone-2', 'x'.repeat(60))
  type('comment:DELETED-1', 'y'.repeat(20))
  type('comment:ENG-1', 'z'.repeat(170))
  assert.deepEqual([kept(), said], [['comment:ENG-1', 'factory:edit:feedback:gone-2'], []])
})

test('the text of a deleted Factory record is not removed for a draft that does not fit anyway', () => {
  const { said, type, kept } = fullDevice(300)
  type('factory:edit:feedback:gone-1', 'x'.repeat(60))
  type('comment:ENG-1', 'z'.repeat(400))
  assert.deepEqual([kept(), said], [['factory:edit:feedback:gone-1'], ['full']])
})

test('when that is not enough, everything stored stays, the new text stays in the tab, and it is said once until there is room again', () => {
  const storage = smallStorage(150)
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  let said = 0
  let due: (() => void) | null = null
  keepDrafts({ store, storage, account: 'acct_1', timers: { set: fn => { due = fn; return 1 }, clear: () => {} }, onFull: () => { said++ } })
  const type = (id: string, text: string) => {
    store.update(s => ({ composerDrafts: { ...s.composerDrafts, [id]: text } }))
    due?.()
  }
  type('comment:ENG-1', 'y'.repeat(60))
  for (const size of [70, 80, 90]) type('comment:ENG-2', 'z'.repeat(size))
  assert.deepEqual([Object.keys(saved(storage).composerDrafts), said, (store.getState().composerDrafts!['comment:ENG-2'] as string).length], [['comment:ENG-1'], 1, 90])
  type('comment:ENG-1', '')
  assert.deepEqual([Object.keys(saved(storage).composerDrafts), said], [['comment:ENG-2'], 1])
  type('comment:ENG-3', 'w'.repeat(90))
  assert.equal(said, 2)
})

test('an answer typed for a build that waits is there again after a reload', () => {
  const storage = memoryStorage()
  const before = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store: before, storage, account: 'acct_1', timers: INSTANT })
  before.update({ composerDrafts: { 'attempt:w-1:1:answer': 'Use UTC' } })
  const after = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store: after, storage, account: 'acct_1', timers: INSTANT })
  assert.deepEqual(after.getState().composerDrafts, { 'attempt:w-1:1:answer': 'Use UTC' })
})

test('a draft names the record it is on only where there is one, so nothing else counts as useless', () => {
  const on = {
    'comment:ENG-1': ['issues', 'ENG-1'], 'factory:comment:requirement:r': ['requirements', 'r'], 'factory:comment:theme:t:block': ['feedbackThemes', 't'], 'factory:edit:workOrders:w': ['workOrders', 'w'],
    'factory:edit:unknown:x': null, 'factory:comment:unknown:x': null, 'factory:reply:c': null, 'factory:new:requirement:p': null, 'factory:p': null, 'factory-chat:p': null, 'attempt:a:answer': null, work: null, 'session:s': null, 'session:s:unsent': null, 'start:s': null, 'reply:c': null,
  }
  assert.deepEqual(Object.fromEntries(Object.keys(on).map(key => [key, draftedOn(key)])), on)
})

test('a write that is refused because the account logged out is not a full device', () => {
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  let said = 0
  keepDrafts({ store, storage: { ...memoryStorage(), length: 0, setItem: () => { throw new Error('This account logged out here.') } }, account: 'acct_1', timers: INSTANT, onFull: () => { said++ } })
  store.update({ composerDrafts: { work: 'Typed' } })
  assert.equal(said, 0)
})

test('text that another page deleted on purpose right after it was typed is not stored again', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const heard = new Map<string, () => void>()
  const stop = keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT, page: { document: { visibilityState: 'hidden' }, addEventListener: (type, fn) => { heard.set(type, fn) } } })
  store.update({ composerDrafts: { work: 'Agreed to lose' } })
  assert.deepEqual(saved(storage).composerDrafts, { work: 'Agreed to lose' })
  storage.removeItem('legan.drafts.one.acct_1.composerDrafts.work')
  for (const fn of heard.values()) (fn as (event: unknown) => void)({ key: 'legan.drafts.one.acct_1.composerDrafts.work' })
  stop()
  assert.deepEqual(own(storage), [])
})

test('with no storage, drafts stay in memory only', () => {
  const store = memoryStore({ issueDrafts: {}, composerDrafts: { work: 'Keep me' } })
  keepDrafts({ store, storage: null, account: 'acct_1' })
  assert.deepEqual(store.getState().composerDrafts, { work: 'Keep me' })
})

test('forgetting removes the drafts of the named account and the lists that belong to none, and nothing else', () => {
  const others = { 'legan.drafts.acct_10': '{}', 'legan.drafts.changes.acct_10.t': '{}', 'legan.drafts.documents.acct_10': '{}', 'legan.drafts.one.acct_10.composerDrafts.comment:acct_1.x': '{}', 'legan.sidebar.width': '240' }
  const storage = memoryStorage({ ...others, 'legan.drafts.acct_1': '{}', 'legan.drafts.changes.acct_1.t': '{}', 'legan.drafts.documents.acct_1': '{}', 'legan.drafts.one.acct_1.composerDrafts.comment:a.b\n:c': '{}', 'legan.drafts.back': '[]', 'legan.drafts.sent': '[]' })
  forgetDrafts(storage, 'acct_1')
  const { 'legan.left.acct_1': mark, ...rest } = storage.dump()
  assert.deepEqual([rest, Date.now() - Number(mark) < 1000], [others, true])
})

test('typing fast writes storage once, 300ms after the last batch starts', () => {
  const storage = memoryStorage()
  let writes = 0
  const counted = { ...storage, get length() { return storage.length }, setItem: (k: string, v: unknown) => { writes++; storage.setItem(k, v) } }
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const timers = manualTimers()
  keepDrafts({ store, storage: counted, account: 'acct_1', timers, page: new EventTarget() })
  for (let i = 1; i <= 50; i++) store.update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'x'.repeat(i) } }))
  assert.equal(writes, 0)
  assert.deepEqual(timers.pending().map(t => t.ms), [300])
  timers.fire()
  assert.equal(writes, 1)
  assert.equal(saved(storage).composerDrafts['work'], 'x'.repeat(50))
})

test('leaving the page writes the last draft at once', () => {
  const storage = memoryStorage()
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const timers = manualTimers()
  const page = new EventTarget()
  keepDrafts({ store, storage, account: 'acct_1', timers, page })
  store.update({ composerDrafts: { work: 'Plan the launch' } })
  assert.deepEqual(own(storage), [])
  page.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(saved(storage), { composerDrafts: { work: 'Plan the launch' }, issueDrafts: {} })
  assert.deepEqual(timers.pending(), [])
  store.update({ composerDrafts: { work: 'Plan the launch, then the FAQ' } })
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(saved(storage).composerDrafts['work'], 'Plan the launch, then the FAQ')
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
  assert.deepEqual(own(storage), [])
})

const OLD = 'legan.drafts.acct_1'
const oldValue = (composerDrafts: Data, issueDrafts: Data = {}) => ({ [OLD]: JSON.stringify({ composerDrafts, issueDrafts }) })

test('a page that writes from an old copy of the device, as when two pages save at one moment, takes nothing of another page with it', () => {
  const device = memoryStorage(oldValue({ work: 'Before' }))
  const late = memoryStorage(device.dump())
  const behind = { ...late, get length() { return late.length }, setItem: (key: string, value: string) => { device.setItem(key, value) }, removeItem: (key: string) => { device.removeItem(key) } }
  const [first, second] = [memoryStore({}), memoryStore({})]
  keepDrafts({ store: first, storage: device, account: 'acct_1', timers: INSTANT })
  keepDrafts({ store: second, storage: behind, account: 'acct_1', timers: INSTANT })
  first.update({ composerDrafts: { ...first.getState().composerDrafts, 'comment:ENG-1': 'First page' } })
  second.update({ composerDrafts: { ...second.getState().composerDrafts, 'comment:ENG-2': 'Second page' } })
  assert.deepEqual(saved(device).composerDrafts, { work: 'Before', 'comment:ENG-1': 'First page', 'comment:ENG-2': 'Second page' })
})

test('text of the version before is found, and once sent it stays away, also when an old tab writes its old copy back', () => {
  const storage = memoryStorage(oldValue({ work: 'Sent', 'comment:a.b\n:c': 'Stays' }, { eng: FORM }))
  const old = storage.getItem(OLD)!
  const open = () => { const store = memoryStore({}); return { store, stop: keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT }) } }
  const page = open()
  assert.deepEqual(page.store.getState(), { composerDrafts: { work: 'Sent', 'comment:a.b\n:c': 'Stays' }, issueDrafts: { eng: FORM } })
  page.store.update({ composerDrafts: { 'comment:a.b\n:c': 'Stays' }, issueDrafts: {} })
  page.stop()
  assert.equal(storage.getItem(OLD), old)
  storage.setItem(OLD, old)
  assert.deepEqual(open().store.getState(), { composerDrafts: { 'comment:a.b\n:c': 'Stays' }, issueDrafts: {} })
  storage.setItem(OLD, JSON.stringify({ composerDrafts: { work: 'Typed in the old tab since' } }))
  assert.deepEqual(open().store.getState().composerDrafts, { work: 'Typed in the old tab since' })
})

test('the old value goes only when each of its texts lies under its own key, and what is left of sent ones goes at the start after', () => {
  const storage = memoryStorage(oldValue({ work: 'Kept', 'comment:1': 'Sent' }))
  const store = memoryStore({})
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  store.update({ composerDrafts: { work: 'Kept' } })
  const full = { ...storage, get length() { return storage.length }, setItem: () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }) } }
  moveOlder(full, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, storage.getItem(OLD) !== null], [{ work: 'Kept' }, true])
  moveOlder(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, own(storage).length, storage.getItem(OLD)], [{ work: 'Kept' }, 2, null])
  moveOlder(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, own(storage)], [{ work: 'Kept' }, ['legan.drafts.one.acct_1.composerDrafts.work']])
})

test('on a full device the text stored before stays, and it is said that the new one is not kept', () => {
  const storage = smallStorage(120)
  const store = memoryStore({})
  let said = 0
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT, onFull: () => { said++ } })
  store.update({ composerDrafts: { work: 'Short' } })
  store.update({ composerDrafts: { work: 'x'.repeat(200) } })
  assert.deepEqual([saved(storage).composerDrafts, said], [{ work: 'Short' }, 1])
})

const ONE = 'legan.drafts.one.acct_1.composerDrafts.work'
const ASIDE = 'legan.drafts.one.acct_1.aside.'
const asides = (storage: ReturnType<typeof memoryStorage>) => Object.entries(storage.dump()).filter(([key]) => key.startsWith(ASIDE)).map(([, text]) => text)
const CLOSED: Record<string, Record<string, string>> = {
  'an own key that is not JSON': { [ONE]: 'Ask' },
  'an own key with more in it': { [ONE]: '{"composerDrafts":{"work":"Ask"},"sheet":"x"}' },
  'an own key with another kind of draft': { [ONE]: '{"composerDrafts":{"work":{"words":"Ask"}}}' },
  'an own key without a list': { [ONE]: '{"composerDrafts":"Ask"}' },
  'the value of the version before with another kind of draft': { [OLD]: '{"composerDrafts":{"work":{"words":"Ask"}},"issueDrafts":{}}' },
}
const UNKNOWN: Record<string, Record<string, string>> = {
  'the value of the version before that is not JSON': { [OLD]: 'Ask' },
  'the value of the version before with a list of an unknown kind': { [OLD]: '{"sheetDrafts":{"a":"Ask"}}' },
  'an own key of an unknown kind': { 'legan.drafts.one.acct_1.sheetDrafts.a': '{"sheetDrafts":{"a":"Ask"}}' },
}

for (const [name, stored] of Object.entries({ ...CLOSED, ...UNKNOWN })) test(`${name} is not shown, and stays as it is through typing elsewhere, sending and three starts`, () => {
  const storage = memoryStorage(stored)
  for (let start = 0; start < 3; start++) {
    const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
    const stop = keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
    moveOlder(storage, 'acct_1')
    assert.deepEqual(store.getState(), { issueDrafts: {}, composerDrafts: {} })
    store.update({ composerDrafts: { 'comment:ENG-1': 'Note' } })
    store.update({ composerDrafts: {} })
    stop()
  }
  moveOlder(storage, 'acct_1')
  const [key, text] = Object.entries(stored)[0]!
  assert.deepEqual([Object.keys(storage.dump()), JSON.stringify(storage.dump()[key]).includes('Ask')], [[key], true])
  if (key === ONE) assert.equal(storage.dump()[key], text)
})

for (const [name, stored] of Object.entries(CLOSED)) test(`typing over ${name} keeps both: the new text in its place, the other one beside it until Log out`, () => {
  const storage = memoryStorage({ ...stored, 'legan.drafts.one.acct_2.composerDrafts.work': 'Ask' })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  store.update({ composerDrafts: { work: 'New' } })
  store.update({ composerDrafts: { work: 'New text' } })
  moveOlder(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, asides(storage).length, asides(storage)[0]!.includes('Ask'), storage.getItem(OLD)], [{ work: 'New text' }, 1, true, null])
  storage.setItem(ONE, 'Ask twice')
  store.update({ composerDrafts: { work: 'New text again' } })
  assert.deepEqual([saved(storage).composerDrafts, asides(storage).map(text => text.includes('Ask twice')).sort()], [{ work: 'New text again' }, [false, true]])
  store.update({ composerDrafts: {} })
  moveOlder(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, asides(storage).length], [{}, 2])
  forgetDrafts(storage, 'acct_1')
  assert.deepEqual(Object.keys(storage.dump()).filter(key => key.startsWith('legan.drafts.')), ['legan.drafts.one.acct_2.composerDrafts.work'])
})

const LATER = '§'
async function inOlderVersion<T>(work: () => T | Promise<T>): Promise<T> {
  const { composerDrafts } = VALID
  VALID.composerDrafts = value => composerDrafts(value) && !String(value).startsWith(LATER)
  try {
    return await work()
  } finally {
    VALID.composerDrafts = composerDrafts
  }
}
const typeIn = (storage: DraftStorage, id: string, text: string) => {
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  const stop = keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  const seen = store.getState().composerDrafts![id]
  store.update(s => ({ composerDrafts: { ...s.composerDrafts, [id]: text } }))
  stop()
  return seen
}

test('a draft of a later version, typed over in this one, comes back joined with the new text in the later version, also when it happens twice', async () => {
  const storage = memoryStorage()
  typeIn(storage, 'work', `${LATER} First`)
  assert.equal(await inOlderVersion(() => typeIn(storage, 'work', 'Second')), undefined)
  await inOlderVersion(() => { putBack(storage, 'acct_1'); moveOlder(storage, 'acct_1') })
  assert.deepEqual([saved(storage).composerDrafts, asides(storage).length], [{ work: 'Second' }, 1])
  putBack(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, asides(storage)], [{ work: `${LATER} First\n\nSecond` }, []])
  assert.equal(await inOlderVersion(() => typeIn(storage, 'work', 'Third')), undefined)
  putBack(storage, 'acct_1')
  putBack(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, asides(storage)], [{ work: `${LATER} First\n\nSecond\n\nThird` }, []])
})

test('what cannot be joined comes back once its place is free, and never over what lies there', async () => {
  const storage = memoryStorage()
  const id = 'factory:new:order'
  typeIn(storage, id, `${LATER} {"title":"One"}`)
  await inOlderVersion(() => typeIn(storage, id, '{"title":"Two"}'))
  putBack(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, asides(storage).length], [{ [id]: '{"title":"Two"}' }, 1])
  typeIn(storage, id, '')
  putBack(storage, 'acct_1')
  assert.deepEqual([saved(storage).composerDrafts, asides(storage)], [{ [id]: `${LATER} {"title":"One"}` }, []])
})

test('text beside a draft comes back only while no other tab is open, for that one would write over it', async () => {
  const storage = memoryStorage()
  typeIn(storage, 'work', `${LATER} First`)
  await inOlderVersion(() => typeIn(storage, 'work', 'Second'))
  const held = [{ name: 'legan.place.acct_1.own' }, { name: 'legan.drafts.changes.acct_1.other' }]
  const locks = { request: async (_: string, __: object, work: () => unknown) => work(), query: async () => ({ held }) }
  await putBackAlone(storage, 'acct_1', 'own', locks)
  assert.deepEqual([saved(storage).composerDrafts, hasAside(storage, 'acct_1')], [{ work: 'Second' }, true])
  held.pop()
  await putBackAlone(storage, 'acct_1', 'own', locks)
  assert.deepEqual([saved(storage).composerDrafts, hasAside(storage, 'acct_1')], [{ work: `${LATER} First\n\nSecond` }, false])
})

test('one account keeps 2,000,000 characters of drafts and changes at most, what cannot be read included: then new text is refused, and nothing stored goes', () => {
  assert.equal(MOST_TEXT, 2_000_000)
  const big = { 'legan.drafts.changes.acct_1.7': 'x'.repeat(1_000_000), 'legan.drafts.one.acct_1.sheetDrafts.a': 'y'.repeat(999_000) }
  const storage = memoryStorage({ ...big, 'legan.drafts.changes.acct_2.7': 'z'.repeat(1_000_000), 'legan.drafts.documents.acct_1': JSON.stringify({ d: 'w'.repeat(1_000_000) }) })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  let said = 0
  let due: (() => void) | null = null
  keepDrafts({ store, storage, account: 'acct_1', timers: { set: fn => { due = fn; return 1 }, clear: () => {} }, onFull: () => { said++ } })
  const type = (work: string) => {
    store.update({ composerDrafts: { work } })
    due?.()
  }
  type('a'.repeat(700))
  assert.deepEqual([String(saved(storage).composerDrafts['work']).length, said], [700, 0])
  type('a'.repeat(900))
  type('a'.repeat(950))
  assert.deepEqual([String(saved(storage).composerDrafts['work']).length, said, store.getState().composerDrafts!['work']], [700, 1, 'a'.repeat(950)])
  for (const [key, text] of Object.entries(big)) assert.ok(storage.getItem(key) === text, key)
  type('a'.repeat(600))
  assert.equal(String(saved(storage).composerDrafts['work']).length, 600)
})

test('at the 2,000,000 characters nothing stored goes, a draft on a deleted record included, and it is said once that new text is not kept', () => {
  const deleted = { 'legan.drafts.one.acct_1.composerDrafts.comment:DELETED-1': JSON.stringify({ composerDrafts: { 'comment:DELETED-1': 'x'.repeat(1_000) } }) }
  const storage = memoryStorage({ ...deleted, 'legan.drafts.changes.acct_1.7': 'y'.repeat(1_998_000) })
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  let said = 0
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT, useless: key => key === 'comment:DELETED-1', onFull: () => { said++ } })
  const before = storage.dump()
  for (const work of ['z'.repeat(1_000), 'z'.repeat(1_001)]) {
    store.update(s => ({ composerDrafts: { ...s.composerDrafts, work } }))
    assert.deepEqual([JSON.stringify(storage.dump()) === JSON.stringify(before), said], [true, 1])
  }
})

test('on a full device typing over text that cannot be read leaves that text where it is', () => {
  const text = JSON.stringify({ composerDrafts: { work: { words: 'x'.repeat(100) } } })
  const storage = smallStorage(text.length + 40)
  storage.setItem(ONE, text)
  const store = memoryStore({ issueDrafts: {}, composerDrafts: {} })
  let said = 0
  keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT, onFull: () => { said++ } })
  store.update({ composerDrafts: { work: 'New' } })
  assert.deepEqual([own(storage as ReturnType<typeof memoryStorage>), storage.getItem(ONE), said], [[ONE], text, 1])
})

test('after a restart a stale move respects a removal and keeps the other tab’s upload', () => {
  const storage = memoryStorage()
  const a = memoryStore()
  const b = memoryStore()
  const source = 'issue:eng:files:unsent'
  const target = 'issue:ops:files:unsent'
  const report = { key: 'a', name: 'report', state: 'ready', fileId: 'f' }
  const running = { key: 'b', name: 'notes', state: 'uploading' }
  const original = { [source]: JSON.stringify([report, running]) }
  const close = keepDrafts({ store: a, storage, account: 'acct_1', timers: INSTANT })
  a.update({ composerDrafts: original })
  const leave = keepDrafts({ store: b, storage, account: 'acct_1', timers: INSTANT })
  a.update({ composerDrafts: { ...original, [target]: JSON.stringify([report]) } })
  a.update({ composerDrafts: original })
  close()
  moveOlder(storage, 'acct_1')
  b.update({ composerDrafts: { [target]: JSON.stringify([report]) } })
  leave()
  assert.deepEqual(saved(storage).composerDrafts, { [source]: JSON.stringify([running]) })
})

test('each project and initiative keeps its own unfinished comment until it is posted', () => {
  const storage = memoryStorage()
  const store = memoryStore()
  const stop = keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  const first = 'activity:comment:project:p'
  const others = { 'activity:comment:project:q': 'Second', 'activity:comment:initiative:p': 'Plan' }
  store.update({ composerDrafts: { [first]: 'First', ...others } })
  assert.equal(namedDrafts(storedDrafts(storage, 'acct_1')).length, 3)
  store.update({ composerDrafts: others })
  stop()
  assert.deepEqual(saved(storage).composerDrafts, others)
  assert.deepEqual(draftedOn(first), ['projects', 'p'])
  assert.deepEqual(draftedOn('activity:comment:initiative:p'), ['initiatives', 'p'])
})

test('a project comment from another address keeps both paragraphs', () => {
  const id = 'activity:comment:project:p'
  const storage = memoryStorage({
    [ASIDE + 'composerDrafts.' + id]: JSON.stringify({ composerDrafts: { [id]: 'First' } }),
    ...oldValue({ [id]: 'Second' }),
  })
  putBack(storage, 'acct_1')
  assert.equal(saved(storage).composerDrafts[id], 'First\n\nSecond')
})

test('an unfinished update and a comment on the same project are listed separately at logout', () => {
  const storage = memoryStorage()
  const store = memoryStore()
  const stop = keepDrafts({ store, storage, account: 'acct_1', timers: INSTANT })
  const id = 'activity:update:project:p'
  const comment = { 'activity:comment:project:p': 'Ready?' }
  const update = JSON.stringify({ version: 2, by: null, author: null, lines: ['Yes', 'Next week'], health: 'On track', links: [{ type: 'doc', id: 'd' }] })
  store.update({ composerDrafts: { ...comment, [id]: update, 'activity:update:initiative:p': '{' } })
  assert.deepEqual(namedDrafts(storedDrafts(storage, 'acct_1')).map(item => item.id), [...Object.keys(comment), id])
  assert.deepEqual(textLeft(storage, 'acct_1').map(item => item.text), ['Ready?', 'Yes\nNext week'])
  assert.deepEqual(draftedOn(id), ['projects', 'p'])
  assert.deepEqual(draftedOn('activity:update:initiative:p'), ['initiatives', 'p'])
  store.update({ composerDrafts: comment })
  stop()
  assert.deepEqual(saved(storage).composerDrafts, comment)
})

test('logout counts a linked update but no health choice on its own', () => {
  const fields = { version: 2, by: null, author: null, health: 'At risk', lines: [''], links: [] }
  const id = 'activity:update:project:p'
  const composerDrafts = { [id]: JSON.stringify({ ...fields, links: [{ type: 'doc', id: 'd' }] }), 'activity:update:project:q': JSON.stringify(fields) }
  assert.deepEqual(namedDrafts({ composerDrafts }).map(item => item.id), [id])
})
