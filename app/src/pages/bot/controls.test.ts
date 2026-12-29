import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotNotices, BotNoticesChange } from '../../../../shared/index.ts'
import { createControls, guess, mayDo } from './controls.ts'
import { notices } from './testing/day.ts'

const settle = () => new Promise(resolve => setTimeout(resolve, 5))

function server() {
  let now = notices()
  const asked: BotNoticesChange[] = []
  const answers: Array<(refuse?: boolean) => Promise<unknown>> = []
  return {
    asked,
    next: async (refuse = false) => { answers.shift()?.(refuse); await settle() },
    elsewhere: (wanted: BotNoticesChange) => { now = guess(wanted, now) },
    source: {
      notices: () => Promise.resolve(now),
      changeNotices: (wanted: BotNoticesChange) => new Promise<BotNotices>((resolve, reject) => {
        asked.push(wanted)
        answers.push(async refuse => (refuse ? reject(new Error('refused')) : resolve(now = guess(wanted, now))))
      }),
    },
  }
}

test('a change shows at once, and two quick ones are saved one after the other', async () => {
  const { source, asked, next } = server()
  const controls = createControls(source, () => assert.fail('nothing should fail'))
  await controls.read()
  void controls.change({ kinds: { finished: 'off' } })
  void controls.change({ dailyLimit: 9 })
  assert.deepEqual([controls.get().now?.kinds.finished, controls.get().now?.dailyLimit, asked.length], ['off', 9, 1])
  await next()
  assert.deepEqual([controls.get().now?.kinds.finished, controls.get().now?.dailyLimit, asked.length], ['off', 9, 2])
  await next()
  assert.equal(controls.get().now?.dailyLimit, 9)
})

test('a change that is refused goes back alone, and the next one still counts', async () => {
  const { source, next } = server()
  let failed = 0
  const controls = createControls(source, () => { failed++ })
  await controls.read()
  void controls.change({ kinds: { finished: 'off' } })
  void controls.change({ dailyLimit: 9 })
  await next(true)
  assert.deepEqual([controls.get().now?.kinds.finished, controls.get().now?.dailyLimit, failed], ['at_once', 9, 1])
  await next()
  assert.deepEqual([controls.get().now?.kinds.finished, controls.get().now?.dailyLimit], ['at_once', 9])
})

test('settings that did not load can be asked for again', async () => {
  let fails = true
  const controls = createControls({ notices: () => (fails ? Promise.reject(new TypeError('offline')) : Promise.resolve(notices())), changeNotices: () => Promise.reject(new Error('not asked')) }, () => assert.fail('nothing should fail'))
  await controls.read()
  assert.deepEqual([controls.get().status, controls.get().why], ['failed', 'Check your connection and try again.'])
  fails = false
  await controls.retry()
  assert.equal(controls.get().status, 'ready')
})

test('settings that the server could not give say what the server said', async () => {
  const busy = Object.assign(new Error('Legan is taking too long to answer. Try again in a minute.'), { status: 503, code: 'database_busy' })
  const controls = createControls({ notices: () => Promise.reject(busy), changeNotices: () => Promise.reject(new Error('not asked')) }, () => assert.fail('nothing should fail'))
  await controls.read()
  assert.deepEqual([controls.get().status, controls.get().why], ['failed', busy.message])
})

test('settings changed elsewhere are read again after the change that is being saved', async () => {
  const { source, elsewhere, next } = server()
  const controls = createControls(source, () => assert.fail('nothing should fail'))
  await controls.read()
  void controls.change({ dailyLimit: 9 })
  elsewhere({ kinds: { finished: 'morning' } })
  void controls.read()
  await settle()
  assert.deepEqual([controls.get().now?.dailyLimit, controls.get().now?.kinds.finished], [9, 'at_once'])
  await next()
  assert.deepEqual([controls.get().now?.dailyLimit, controls.get().now?.kinds.finished], [9, 'morning'])
})

test('a change made while the settings are read again does not jump back', async () => {
  const { source, next } = server()
  const controls = createControls(source, () => assert.fail('nothing should fail'))
  await controls.read()
  void controls.read()
  void controls.change({ dailyLimit: 9 })
  await settle()
  assert.equal(controls.get().now?.dailyLimit, 9)
  await next()
  assert.equal(controls.get().now?.dailyLimit, 9)
})

test('what I may read and do names slides and files, and that messages start work without the conversation too', () => {
  const at = (on: boolean, telegram: boolean, email: boolean) => mayDo(on, { connected: { telegram, email } })
  assert.deepEqual(at(true, true, true).read, ['Your issues, projects and documents, except private issues', 'Your slides and files', 'Messages and files you send me', 'Email you forward to me'])
  assert.deepEqual(at(true, true, true).run, ['Run work you ask for on your computer', 'Send the notices you choose'])
  assert.deepEqual(at(false, false, false), { read: ['Your issues, projects and documents, except private issues', 'Your slides and files'], run: ['Send the notices you choose'] })
  assert.deepEqual(at(true, true, false).read.slice(2), ['Messages and files you send me'])
  assert.deepEqual(at(false, true, false).read.slice(2), ['Messages and files you send me on Telegram'])
  assert.deepEqual(at(false, true, true).read.slice(2), ['Messages and files you send me on Telegram', 'Email you forward to me'])
  assert.deepEqual(at(false, false, true).read.slice(2), ['Email you forward to me'])
  assert.equal(at(false, true, false).run[0], 'Run work you send me on Telegram')
  assert.equal(at(false, false, true).run[0], 'Run work you send me by email')
  assert.equal(at(false, true, true).run[0], 'Run work you send me on Telegram or by email')
})

test('what I may read follows what the server allows, with when I last looked something up', () => {
  const now = new Date(2026, 11, 24, 15, 0)
  const read = (on: boolean, lastAt: string | null) => mayDo(false, { connected: {}, reads: { on, lastAt } }, now).read
  assert.deepEqual(read(true, new Date(2026, 11, 24, 14, 2).toISOString()), ['Your issues, projects and documents, except private issues (last looked up today, 2:02 PM)', 'Your slides and files'])
  assert.deepEqual(read(true, null), ['Your issues, projects and documents, except private issues', 'Your slides and files'])
  assert.deepEqual(read(false, now.toISOString()), [])
  assert.deepEqual(mayDo(true, { connected: {}, reads: { on: false, lastAt: null } }).read, ['The title and status of issues you start or answer here', 'Messages and files you send me'])
})

test('the switch for reading shows at once and keeps when I last looked something up', () => {
  const reads = { on: true, lastAt: '2026-12-24T14:02:00.000Z' }
  assert.deepEqual(guess({ mayRead: false }, { ...notices(), reads }).reads, { ...reads, on: false })
})
