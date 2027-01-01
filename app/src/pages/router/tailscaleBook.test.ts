import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate as turnOfTheLoop } from 'node:timers/promises'
import type { TailscaleOnComputer } from '../../../../shared/index.ts'
import { GIVE_UP_MS, GOING_MS, LATER_MS, SOON_MS, tailscaleBook, type Followed } from './tailscaleBook.ts'

const FINE: TailscaleOnComputer = { not: null, tailscale: 'running', network: 'same', recent: true, signIn: null }
const ENDED: TailscaleOnComputer = { ...FINE, tailscale: 'ended', network: null }
const ASKED: TailscaleOnComputer = { ...ENDED, signIn: { step: 'asked', reason: null, askedAt: '2026-12-30T10:00:00.000Z', endsAt: null } }
const computer = (id: string, more: Partial<Followed> = {}): Followed => ({ id, name: id, os: 'Ubuntu 24.04', status: 'online', runnerVersion: '1.0.0', ...more })
const TWENTY = ['desktop', ...Array.from({ length: 19 }, (_, i) => `c${i}`)].map(id => computer(id))
const TEN_MINUTES = 10 * 60_000

type Reply = Promise<TailscaleOnComputer | null>

function setUp(t: TestContext, computers = TWENTY, states: Record<string, TailscaleOnComputer> = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const reads: string[] = []
  const tab = { hidden: false }
  const open = { now: {} as Record<string, number>, most: 0 }
  const how = { reply: async (id: string, _signal: AbortSignal): Reply => states[id] ?? FINE }
  const book = tailscaleBook(async (id, signal) => {
    reads.push(id)
    open.now[id] = (open.now[id] ?? 0) + 1
    open.most = Math.max(open.most, open.now[id])
    try { return await how.reply(id, signal) } finally { open.now[id]-- }
  }, () => tab.hidden)
  const settle = () => turnOfTheLoop()
  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 1000) {
      t.mock.timers.tick(1000)
      await settle()
    }
  }
  const during = async (ms: number) => {
    reads.length = 0
    await pass(ms)
    return reads.length
  }
  book.follow(computers)
  const stop = book.start()
  t.after(stop)
  return { book, states, reads, tab, open, how, settle, pass, during, stop, of: (id: string) => reads.filter(one => one === id).length }
}

test('every online computer, the hub too, is read on opening, when the person comes back, and every five minutes', async t => {
  const { book, reads, during, settle } = setUp(t, [...TWENTY, computer('away', { status: 'offline' }), computer('tall', { os: 'Windows 11' })])
  await settle()
  assert.deepEqual([reads.length, reads.includes('desktop'), reads.includes('away'), reads.includes('tall')], [20, true, false, false])
  assert.equal(await during(TEN_MINUTES), 40)
  reads.length = 0
  book.look()
  book.look()
  await settle()
  assert.equal(reads.length, 20)
})

test('only the computer that needs something is read every ten seconds, and only while it’s online', async t => {
  const { book, states, during, of, settle } = setUp(t, TWENTY, { c0: ENDED })
  await settle()
  assert.equal(await during(TEN_MINUTES), 98)
  assert.deepEqual([of('c0'), of('c1')], [60, 2])
  assert.equal(await during(TEN_MINUTES), 98)
  book.follow(TWENTY.map(one => one.id === 'c0' ? computer('c0', { status: 'offline' }) : one))
  assert.equal(await during(TEN_MINUTES), 38)
  states['c0'] = FINE
  book.follow(TWENTY)
  assert.deepEqual([await during(TEN_MINUTES), book.told()['c0']?.state], [40, FINE])
})

test('a sign-in that ends is known after five minutes at the latest, also the hub’s own, and everybody hears it', async t => {
  const { book, states, pass, settle } = setUp(t)
  await settle()
  let heard = 0
  book.listen(() => { heard++ })
  await pass(LATER_MS)
  assert.equal(heard, 0)
  Object.assign(states, { desktop: ENDED, c3: ENDED })
  await pass(LATER_MS)
  assert.deepEqual([book.told()['desktop']?.state, book.told()['c3']?.state, heard], [ENDED, ENDED, 2])
})

test('a Mac that waits for its person is looked at again soon, also when its details are closed', async t => {
  const unread: TailscaleOnComputer = { ...FINE, tailscale: 'unreadable', network: null }
  const { book, states, during, of, settle } = setUp(t, [computer('mini', { os: 'macOS 26.1' }), computer('studio')], { mini: unread, studio: unread })
  await settle()
  await during(SOON_MS * 3)
  assert.deepEqual([of('mini'), of('studio')], [3, 0])
  states['mini'] = ENDED
  await during(SOON_MS)
  assert.equal(book.told()['mini']?.state, ENDED)
})

test('a hidden tab and a page that was left read nothing, and coming back reads once', async t => {
  const { book, reads, tab, during, settle, stop } = setUp(t, TWENTY, { c0: ENDED })
  await settle()
  tab.hidden = true
  book.look()
  assert.equal(await during(TEN_MINUTES), 0)
  tab.hidden = false
  book.look()
  await settle()
  assert.equal(reads.length, 20)
  stop()
  book.look()
  assert.equal(await during(TEN_MINUTES), 0)
})

test('a read that never answers is given up, holds up no other computer, and is never open twice', async t => {
  const { book, states, how, open, during, of, settle } = setUp(t, TWENTY, { c0: ENDED })
  await settle()
  const well = how.reply
  how.reply = (id, signal) => id === 'c0' || id === 'c1' ? new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('stopped'))) }) : well(id, signal)
  await during(LATER_MS)
  assert.deepEqual([of('c1'), of('c2'), of('c0') >= LATER_MS / (GIVE_UP_MS + SOON_MS), of('c0') <= LATER_MS / GIVE_UP_MS], [1, 1, true, true])
  assert.deepEqual(book.told()['c0'], { state: ENDED, unread: true })
  how.reply = well
  states['c0'] = FINE
  await during(GIVE_UP_MS + SOON_MS)
  assert.deepEqual([book.told()['c0'], open.most], [{ state: FINE, unread: false }, 1])
})

test('an answer that was given up or is older than a press never replaces the newer one', async t => {
  const { book, how, pass, settle } = setUp(t, [computer('laptop')])
  const answers: ((state: TailscaleOnComputer) => void)[] = []
  how.reply = () => new Promise(resolve => { answers.push(resolve) })
  await settle()
  book.look()
  await settle()
  answers[0]!(ENDED)
  await settle()
  await pass(GIVE_UP_MS + SOON_MS * 2)
  assert.equal(answers.length, 3)
  answers[2]!(ASKED)
  await settle()
  answers[1]!(FINE)
  await settle()
  assert.equal(book.told()['laptop']?.state, ASKED)
  await pass(SOON_MS)
  book.signed('laptop', { ...ASKED.signIn!, step: 'link' })
  answers[3]!(FINE)
  await settle()
  assert.equal(book.told()['laptop']?.state?.signIn?.step, 'link')
})

test('while the details are open and the person signs in, they follow every second, and a press shows at once', async t => {
  const { book, states, settle, during, reads } = setUp(t, [computer('laptop'), computer('studio')])
  states['laptop'] = ENDED
  await settle()
  const close = book.watch('laptop')
  await settle()
  states['laptop'] = ASKED
  book.signed('laptop', ASKED.signIn!)
  assert.deepEqual(book.told()['laptop']?.state, ASKED)
  assert.equal(await during(SOON_MS), SOON_MS / GOING_MS)
  close()
  assert.equal(await during(SOON_MS), 1)
  assert.equal(reads.includes('studio'), false)
})

test('the details of an offline computer are read when they open, and a fresh read starts after the open one', async t => {
  const { book, reads, states, how, settle } = setUp(t, [computer('laptop', { status: 'offline' })])
  await settle()
  assert.equal(reads.length, 0)
  let answer: (state: TailscaleOnComputer) => void = () => {}
  how.reply = () => new Promise(resolve => { answer = resolve })
  book.watch('laptop')
  const [same, anew] = [book.read('laptop'), book.readAnew('laptop')]
  how.reply = async () => states['laptop']!
  states['laptop'] = { ...ENDED, recent: false }
  answer(ENDED)
  assert.deepEqual([await same, await anew, reads.length], [ENDED, states['laptop'], 2])
  assert.equal(await book.read('nobody'), null)
})

test('a computer that leaves the list takes its answer with it, also one still on its way', async t => {
  const { book, how, settle } = setUp(t, [computer('laptop'), computer('studio')], { laptop: ENDED })
  await settle()
  let answer: (state: TailscaleOnComputer) => void = () => {}
  how.reply = () => new Promise(resolve => { answer = resolve })
  const late = book.read('laptop')
  book.follow([computer('studio')])
  assert.deepEqual(Object.keys(book.told()), ['studio'])
  answer(ENDED)
  await late
  await settle()
  assert.deepEqual(Object.keys(book.told()), ['studio'])
  assert.equal(await book.read('laptop'), null)
})

test('a computer that comes back, is updated or is new is read at once, but not in a hidden tab', async t => {
  const { book, reads, tab, settle } = setUp(t, [computer('laptop'), computer('studio')])
  const after = async (...computers: Followed[]) => {
    await settle()
    reads.length = 0
    book.follow(computers)
    await settle()
    return [...reads]
  }
  const studio = computer('studio')
  assert.deepEqual(await after(computer('laptop'), studio), [])
  assert.deepEqual(await after(computer('laptop', { status: 'offline' }), studio), [])
  assert.deepEqual(await after(computer('laptop'), studio), ['laptop'])
  assert.deepEqual(await after(computer('laptop', { runnerVersion: '1.0.1' }), studio), ['laptop'])
  assert.deepEqual(await after(computer('laptop', { runnerVersion: '1.0.1' }), studio, computer('mini')), ['mini'])
  tab.hidden = true
  assert.deepEqual(await after(computer('laptop'), studio, computer('mini'), computer('kitchen')), [])
  book.look()
  await settle()
  assert.deepEqual(reads, [])
  tab.hidden = false
  book.look()
  await settle()
  assert.equal(reads.length, 4)
})

test('details that close slow the reading down, and only when nobody else has them open', async t => {
  const { book, during, settle } = setUp(t, [computer('laptop')], { laptop: ASKED })
  await settle()
  const [first, second] = [book.watch('laptop'), book.watch('laptop')]
  await settle()
  assert.equal(await during(SOON_MS), 10)
  first()
  assert.equal(await during(SOON_MS), 10)
  second()
  assert.equal(await during(SOON_MS - GOING_MS), 0)
  assert.equal(await during(GOING_MS), 1)
})
