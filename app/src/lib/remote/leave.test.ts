import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../store.ts'
import { ASK_AFTER_MS, createLeave, sweepDrafts, tidyDrafts, together, unsavedIn } from './leave.ts'
import type { Ended, Unsaved } from './leave.ts'

const item = (id: string, stuck = false): Unsaved => ({ collection: 'documents', id, stuck })
const turn = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

function setUp({ left = [], online = true, ends = true as Ended, back = Promise.resolve() }: { left?: Unsaved[]; online?: boolean; ends?: Ended; back?: Promise<unknown> } = {}) {
  const world = { left, online, ends, flushed: 0, ended: 0, back }
  const timers: { fn: () => void; at: number }[] = []
  const watchers = new Set<() => void>()
  const shown: (string | null)[] = []
  let clock = 0
  const leave = createLeave({
    flush: () => { world.flushed++; return world.back },
    unsaved: () => world.left,
    online: () => world.online,
    watch: fn => { watchers.add(fn); return () => watchers.delete(fn) },
    show: next => {
      shown.push(next && `${next.state} ${next.left.length}${next.reachable ? '' : ' unreachable'}`)
      for (const fn of Array.from(watchers)) fn()
    },
    end: async () => { world.ended++; return world.ends },
    later: (fn, ms) => { const timer = { fn, at: clock + ms }; timers.push(timer); return () => { const at = timers.indexOf(timer); if (at >= 0) timers.splice(at, 1) } },
  })
  const pass = async (ms: number) => {
    await turn()
    clock += ms
    for (const timer of timers.filter(t => t.at <= clock)) { timers.splice(timers.indexOf(timer), 1); timer.fn() }
    await turn()
  }
  const change = async (next: Partial<typeof world>) => { Object.assign(world, next); for (const fn of Array.from(watchers)) fn(); await turn() }
  return { leave, world, shown, pass, change, watchers }
}

test('a tab with nothing unsaved leaves another tab a moment to save before the session ends for both', async () => {
  const { leave, world, pass } = setUp()
  void leave.press()
  await pass(99)
  assert.equal(world.ended, 0)
  await pass(1)
  assert.equal(world.ended, 1)
})

test('with everything saved, logging out goes on at once and asks nothing', async () => {
  const { leave, world, shown, pass } = setUp()
  const done = leave.press()
  await pass(100)
  assert.deepEqual([await done, world.flushed, world.ended, shown], [true, 1, 1, ['saving 0']])
})

test('it waits for what is on its way, and logs out by itself once that is saved', async () => {
  const { leave, world, shown, pass, change } = setUp({ left: [item('a'), item('b')] })
  const done = leave.press()
  await pass(1000)
  assert.deepEqual([world.ended, shown], [0, ['saving 2']])
  await change({ left: [item('b')] })
  await change({ left: [] })
  await pass(100)
  assert.deepEqual([await done, world.ended, shown], [true, 1, ['saving 2', 'saving 1', 'saving 0']])
})

test('after five seconds it asks, never ends on its own with something unsaved, and still logs out once it is saved', async () => {
  const { leave, world, shown, pass, change } = setUp({ left: [item('a')] })
  const done = leave.press()
  await pass(ASK_AFTER_MS - 1)
  assert.equal(shown.at(-1), 'saving 1')
  await pass(1)
  assert.equal(shown.at(-1), 'asking 1')
  await pass(600_000)
  assert.equal(world.ended, 0)
  await change({ left: [] })
  await pass(100)
  assert.deepEqual([await done, world.ended], [true, 1])
})

test('what cannot be saved by waiting is asked about at once', async () => {
  const { leave, shown, change } = setUp({ left: [item('a', true)] })
  void leave.press()
  await turn()
  assert.deepEqual(shown, ['asking 1'])
  await change({ left: [item('a', true), item('b')] })
  assert.equal(shown.at(-1), 'saving 2')
})

test('staying ends nothing and forgets the press, and losing them ends once', async () => {
  const first = setUp({ left: [item('a')] })
  const stayed = first.leave.press()
  void first.leave.stay()
  await first.pass(ASK_AFTER_MS * 2)
  await first.change({ left: [] })
  await first.pass(100)
  assert.deepEqual([await stayed, first.world.ended, first.shown, first.watchers.size], [false, 0, [null], 0])
  const second = setUp({ left: [item('a')] })
  const lost = second.leave.press()
  void second.leave.lose()
  void second.leave.lose()
  assert.equal(await lost, true)
  assert.equal(second.world.ended, 1)
})

test('a yes counts for what the question named, and what turns up after it is saved or asked about first', async () => {
  const left = { list: [item('named', true)] }
  const shown: string[] = []
  let ended = 0
  let hear = () => {}
  let late: Unsaved[] = [item('found while closing')]
  const leave = createLeave({
    flush: async () => {},
    unsaved: () => left.list,
    online: () => true,
    watch: fn => { hear = fn; return () => {} },
    show: next => { shown.push(next ? `${next.state} ${next.left.map(x => x.id)}` : 'none') },
    end: async () => { ended++; return true },
    close: async () => { left.list = [item('named', true), ...late] },
    later: () => () => {},
  })
  const done = leave.press()
  await turn()
  assert.equal(shown.at(-1), 'asking named')
  void leave.lose()
  await turn()
  assert.deepEqual([ended, shown.at(-1)], [0, 'saving found while closing'])
  late = []
  left.list = [item('named', true)]
  hear()
  assert.equal(await done, true)
  assert.equal(ended, 1)
})

test('only history that waits stays only history until anything else waits on the same item', () => {
  const [history, more]: Unsaved[] = [{ collection: 'activity', id: 'ENG-1', stuck: false, history: true }, { collection: 'activity', id: 'ENG-1', stuck: false }] as const
  for (const waiting of [[history, more], [more, history]]) assert.deepEqual(unsavedIn({} as AppState, { waiting: () => waiting }, null, false), [more])
  for (const [own, elsewhere] of [[history, more], [more, history]] as const) assert.deepEqual(together([own], [], [elsewhere]), [more])
  assert.deepEqual(together([history], [], [history]), [history])
})

test('a yes to losing a history line is no yes to a reply written on the same item since, and the other way round it is', async () => {
  const waits = (history: boolean): Unsaved => ({ collection: 'activity', id: 'ENG-1', stuck: true, ...(history && { history: true }) })
  for (const [asked, later, ends] of [[true, false, 0], [true, true, 1], [false, true, 1], [false, false, 1]] as const) {
    let left = [waits(asked)]
    let ended = 0
    const leave = createLeave({
      flush: async () => {}, unsaved: () => left, online: () => true, watch: () => () => {}, show: () => {}, later: () => () => {},
      end: async () => { ended++; return true },
      close: async () => { left = [waits(later)] },
    })
    void leave.press()
    await turn()
    void leave.lose()
    await turn()
    assert.equal(ended, ends, `${asked} then ${later}`)
  }
})

test('what another tab says about its own work goes over what this tab reads on the device', () => {
  const going = { collection: 'messages', id: 'ses-1', stuck: false }
  const stored = { ...going, stuck: true }
  assert.deepEqual(together([stored], [], [going]), [going])
  assert.deepEqual(together([], [item('d', true)], [item('d')]), [item('d')])
  assert.deepEqual(together([], [item('d', true)], []), [item('d', true)])
  assert.deepEqual(together([item('d', true)], [], [item('d')]), [item('d', true)])
})

test('when nothing gets through it still asks after five seconds, and goes on by itself once it is saved', async () => {
  const { leave, world, shown, pass, change } = setUp({ left: [item('a')], online: false })
  const done = leave.press()
  await pass(ASK_AFTER_MS)
  assert.deepEqual([shown, world.ended], [['saving 1 unreachable', 'asking 1 unreachable'], 0])
  await change({ online: true })
  assert.equal(shown.at(-1), 'asking 1')
  await change({ left: [] })
  await pass(100)
  assert.equal(await done, true)
})

test('losing them really tries to sign out, and only an unreachable server keeps the person and everything unsaved', async () => {
  const { leave, world, shown, pass, change } = setUp({ left: [item('a')], online: false, ends: 'unreachable' })
  const done = leave.press()
  await pass(ASK_AFTER_MS)
  void leave.lose()
  await pass(0)
  assert.deepEqual([world.ended, shown.at(-1)], [1, 'offline 1 unreachable'])
  await change({ left: [] })
  await pass(ASK_AFTER_MS)
  assert.deepEqual([world.ended, shown.at(-1)], [1, 'offline 1 unreachable'])
  void leave.stay()
  assert.deepEqual([await done, shown.at(-1)], [false, null])
  await change({ ends: true, online: true })
  const again = leave.press()
  await pass(100)
  assert.equal(await again, true)
})

test('once the login is known to be alive, the question comes back with what is unsaved now', async () => {
  const { leave, world, shown, pass, change } = setUp({ left: [item('a', true), item('b', true)], ends: 'unreachable' })
  leave.resume()
  const done = leave.press()
  await pass(100)
  void leave.lose()
  await pass(0)
  assert.deepEqual([world.ended, shown.at(-1)], [1, 'offline 2 unreachable'])
  await change({ left: [item('a', true)], ends: true })
  assert.equal(shown.at(-1), 'offline 2 unreachable')
  leave.resume()
  await pass(ASK_AFTER_MS)
  assert.deepEqual([world.ended, shown.at(-1)], [1, 'asking 1'])
  void leave.lose()
  assert.equal(await done, true)
  assert.equal(world.ended, 2)
})

test('a change heard while the state is still being written is looked at afterwards, not inside it', async () => {
  const { leave, world, watchers, pass } = setUp({ left: [item('a')] })
  void leave.press()
  await pass(200)
  let depth = 0
  let deepest = 0
  Object.defineProperty(world, 'left', { get: () => { deepest = Math.max(deepest, depth); return [item('a'), item('b')] } })
  depth++
  for (const fn of Array.from(watchers)) fn()
  depth--
  await turn()
  assert.equal(deepest, 0)
})

test('a gap between two saves of one edit is not taken for everything saved', async () => {
  const { leave, world, pass, change } = setUp({ left: [item('a')] })
  void leave.press()
  await turn()
  await change({ left: [] })
  await change({ left: [item('a')] })
  await pass(100)
  assert.equal(world.ended, 0)
})

test('right after a reload it first brings back what the last page left on the device', async () => {
  const back = Promise.withResolvers<void>()
  const { leave, world, shown, pass } = setUp({ back: back.promise })
  void leave.press()
  await pass(200)
  assert.deepEqual([world.ended, shown], [0, ['saving 1']])
  world.left = [item('from the last page')]
  back.resolve()
  await pass(100)
  assert.deepEqual([world.ended, shown.at(-1)], [0, 'saving 1'])
  await pass(ASK_AFTER_MS)
  assert.equal(shown.at(-1), 'asking 1')
})

test('when the server cannot end the session, the person is back on the page', async () => {
  const { leave, shown, pass } = setUp({ ends: false })
  const done = leave.press()
  await pass(100)
  assert.deepEqual([await done, shown.at(-1)], [false, null])
})

test('unsaved work is counted once for each record, with unsent messages, open questions, drafts and another tab', () => {
  const state = {
    askedChanges: [{ id: 'q', collection: 'issues', record: 'ENG-1', kind: 'changed', mine: {}, theirs: null }],
    composerDrafts: { 'comment:ENG-1': 'a draft', 'start:ses-1': 'on its way', 'start:ses-2': 'failed', 'start:ses-3': 'sent already', 'start:ses-4': 'after a reload', 'session:ses-5:unsent': 'reply', 'session:ses-6:files:unsent': '[]', 'session:ses-7': 'typed' },
    pendingWork: { 'ses-1': {}, 'ses-2': { error: 'no' }, 'ses-3': { sent: true } },
    pendingReplies: { 'ses-5': { requestId: 'r', text: 'reply', at: '', state: 'sending' } },
  } as unknown as AppState
  const client = { waiting: () => [{ collection: 'documents', id: 'd' }, { collection: 'documents', id: 'd' }, { collection: 'issues', id: 'ENG-1' }] }
  const saver = { unsavedIds: () => new Set(['d', 'e']), state: (id: string) => ({ state: id === 'e' ? 'refused' as const : 'saving' as const, error: null }) }
  assert.deepEqual(unsavedIn(state, client, saver, true).map(x => `${x.collection}/${x.id}${x.stuck ? ' stuck' : ''}`), ['documents/d', 'issues/ENG-1 stuck', 'documents/e stuck', 'messages/ses-1', 'messages/ses-2 stuck', 'messages/ses-4 stuck', 'messages/ses-5', 'unsent/comment:ENG-1 stuck', 'unsent/session:ses-7 stuck', 'tabs/other stuck'])
})

const NOTHING = { waiting: () => [] }

test('a comment that wasn’t saved is named once for its issue, also beside one that waits', () => {
  const said = (id: string, record: string) => ({ id, collection: 'activity', record, kind: 'refused', mine: { value: [{ id, kind: 'comment', text: 'words' }] }, theirs: null, said: { what: 'comment', why: 'long' } })
  const state = { askedChanges: [said('a', 'ENG-1'), said('b', 'ENG-1'), said('c', 'ENG-2')] } as unknown as AppState
  const client = { waiting: () => [{ collection: 'comments', id: 'ENG-1' }, { collection: 'deletedComments', id: 'ENG-1' }] }
  assert.deepEqual(unsavedIn(state, client, null, false).map(x => [x.collection, x.id, x.stuck]), [['comments', 'ENG-1', true], ['deletedComments', 'ENG-1', false], ['comments', 'ENG-2', true]])
})
const countedIn = (state: object, sent?: readonly Unsaved[]) => unsavedIn(state as AppState, NOTHING, null, false, sent).map(x => `${x.collection}/${x.id}${x.stuck ? ' stuck' : ''}`)

test('signing out counts a reply waiting for the first run as unsent before and after a reload', () => {
  const composerDrafts = { 'start:ses-1': 'edited' }
  const pendingWork = { 'ses-1': { waitingForFirst: true } }
  assert.deepEqual(countedIn({ composerDrafts, pendingWork }), ['messages/ses-1 stuck'])
  assert.deepEqual(countedIn({ composerDrafts }), ['messages/ses-1 stuck'])
})

test('whatever was written or attached and not sent is asked about, once for each message, and so is every started record that has content', () => {
  const file = (state: string) => JSON.stringify([{ key: 'k', name: 'lease.pdf', state }])
  assert.deepEqual(countedIn({ composerDrafts: {
    'work:files:unsent': file('ready'),
    'session:ses-1:files:unsent': file('uploading'),
    'session:ses-1:extras:unsent': JSON.stringify({ sources: [], quote: { text: 'the fee', label: 'Lease' } }),
    'session:ses-2:extras:unsent': JSON.stringify({ sources: ['d-1'], quote: null }),
    'session:ses-3:files:unsent': file('failed'),
    'session:ses-4:files:unsent': 'not a list',
    'session:ses-2': 'typed with sources',
    'session:ses-5': 'only typed',
    'comment:ENG-1': 'a comment',
    'factory:p-1': 'typed with a source',
    'factory:p-1:sources': 'd-1 d-2',
    'reply:c-1': '  ',
    'factory:new:requirement:any': '{"title":"started"}',
    'factory:new:blueprint:any': '',
  }, issueDrafts: { leg: { title: 'started' } } }), ['unsent/work stuck', 'unsent/session:ses-1 stuck', 'unsent/session:ses-2 stuck', 'unsent/session:ses-5 stuck', 'unsent/comment:ENG-1 stuck', 'unsent/factory:p-1 stuck', 'started/leg stuck', 'started/factory:new:requirement:any stuck'])
})

test('a stop that is still owed is waited for, and so is one on its way to the server', () => {
  const composerDrafts = { 'session:ses-1:stop:unsent': JSON.stringify(['req-1']), 'session:ses-2:stop:unsent': '[]' }
  assert.deepEqual(countedIn({ composerDrafts }), ['stops/ses-1'])
  assert.deepEqual(countedIn({}, [{ collection: 'stops', id: 'run-1', stuck: false }, { collection: 'stops', id: 'run-2', stuck: true }, { collection: 'documents', id: 'd', stuck: false }]), ['stops/run-1', 'stops/run-2 stuck', 'documents/d'])
  assert.deepEqual(countedIn({ composerDrafts: { 'session:ses-1:unsent': '{}' }, pendingReplies: { 'ses-1': { state: 'stopping' } } }), ['messages/ses-1'])
})

function deviceOf(entries: Record<string, string>) {
  const box = new Map(Object.entries(entries))
  return { get length() { return box.size }, key: (i: number) => [...box.keys()][i] ?? null, getItem: (key: string) => box.get(key) ?? null, setItem: (key: string, text: string) => void box.set(key, text), removeItem: (key: string) => void box.delete(key), names: () => [...box.keys()].sort() }
}

test('the shared old value and the old notes stay while any other page of the account may be open, and go when this one is alone', async () => {
  const old = { 'legan.drafts.acct_1': '{"composerDrafts":{"work":"Typed"}}', 'legan.taken.acct_1@legan.app': '{"p":"x","q":"y"}', 'legan.taken.acct_1@legan.app\nq': 'null', 'legan.drafts.acct_10': '{"composerDrafts":{"work":"Theirs"}}' }
  const mine = ['legan.place.acct_1.me', 'legan.new.split.acct_1.me', 'legan.drafts.changes.acct_1.me', 'legan.place.acct_10.other']
  for (const other of ['legan.drafts.changes.acct_1.old', 'legan.new.one.acct_1.old', 'legan.new.split.acct_1.frame', 'legan.place.acct_1.new']) {
    const device = deviceOf(old)
    await tidyDrafts(device, 'acct_1', 'me', locksWith([...mine, other]))
    assert.deepEqual(device.names(), Object.keys(old).sort(), other)
  }
  const device = deviceOf(old)
  await tidyDrafts(device, 'acct_1', 'me', null)
  assert.deepEqual(device.names(), Object.keys(old).sort(), 'nobody can tell without locks')
  await tidyDrafts(device, 'acct_1', 'me', locksWith(mine))
  assert.deepEqual(device.names(), ['legan.drafts.acct_10', 'legan.drafts.one.acct_1.composerDrafts.work', 'legan.taken.acct_1@legan.app\np'])
})

test('text under its own key goes at the next start of anyone after its account logged out in a tab that does not know it', async () => {
  for (const mark of ['1', 'done']) {
    const device = deviceOf({ 'legan.left.acct_1': mark, 'legan.drafts.one.acct_1.composerDrafts.work': '{"composerDrafts":{"work":"Typed"}}', 'legan.drafts.one.acct_10.composerDrafts.work': '{"composerDrafts":{"work":"Theirs"}}' })
    await sweepDrafts(device, null, locksWith([]) as unknown as LockManager, null)
    assert.deepEqual(device.names(), ['legan.drafts.one.acct_10.composerDrafts.work', 'legan.left.acct_1'])
  }
})

const locksWith = (held: string[]) => ({ request: async (_name: string, _options: object, work: () => unknown) => work(), query: async () => ({ held: held.map(name => ({ name })) }) })

test('text still at another address is the same line as the started record named there, and only that one', () => {
  const at = (origin: string, id: string, title?: string): Unsaved => ({ collection: 'started', id, stuck: true, at: origin, ...(title && { title }) })
  const left = (host: string, ...place: string[]): Unsaved => ({ collection: 'other-address', id: JSON.stringify(place), stuck: true, at: host })
  const [old, office] = ['https://task.legan.test', 'https://office.legan.test']
  const named = [at(old, 'eng', 'Cups'), at(old, 'factory:new:requirement:p')]
  const alone = [left('task.legan.test', 'drafts', 'issueDrafts', 'eng'), left('task.legan.test', 'drafts', 'composerDrafts', 'factory:new:requirement:p')]
  assert.deepEqual(together([], alone, named), named)
  assert.deepEqual(together([], alone, []), alone, 'nothing is hidden that no line names')
  const others = {
    'another host': left('office.legan.test', 'drafts', 'issueDrafts', 'eng'),
    'another issue of the team': left('task.legan.test', 'drafts', 'issueDrafts', 'eng:2'),
    'the files of the issue': left('task.legan.test', 'drafts', 'composerDrafts', 'issue:eng:files:unsent'),
    'a document with the id of the issue': left('task.legan.test', 'documents', 'eng'),
    'a change to a record with the id of the issue': left('task.legan.test', 'changes', 'issueDrafts', 'eng'),
    'other text under the key of the issue': left('task.legan.test', 'drafts', 'composerDrafts', 'eng'),
    'a place nobody can read': { ...left('task.legan.test'), id: 'eng' },
  }
  for (const [what, other] of Object.entries(others)) assert.deepEqual(together([], [other], named), [...named, other], what)
  assert.deepEqual(together([], [left('task.legan.test', 'drafts', 'issueDrafts', 'eng')], [at(office, 'eng')]).length, 2, 'a record named at one address hides nothing at another')
})
