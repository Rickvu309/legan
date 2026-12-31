import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startModules, type Db, type ModuleHandle, type Tx } from '../../platform/index.ts'
import { eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { AT, chat, CLAUDE, MODULES } from './testing/chat.ts'
import { createTurns, type TurnDeps } from './turns.ts'

const STOPPED = 'This answer was stopped.'

function loseAnswer(db: Db, saved: boolean): void {
  const { tx } = db
  db.tx = (async (fn: (inner: Tx) => Promise<unknown>) => {
    db.tx = tx
    await tx(async inner => {
      await fn({ query: inner.query, beforeCommit: inner.beforeCommit, afterCommit: () => {} })
      if (!saved) throw new Error('The connection was lost.')
    })
    throw new Error('The answer was lost.')
  }) as typeof tx
}

function failOnce(db: Db, call: number): void {
  const { tx } = db
  let calls = 0
  db.tx = (async (fn: (inner: Tx) => Promise<unknown>) => {
    if (++calls < call) return tx(fn)
    db.tx = tx
    throw new Error('The database is away.')
  }) as typeof tx
}

async function answering(t: TestContext, { running = true } = {}) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  const entry = await c.write('What is waiting?')
  c.at(1000)
  await c.handle.look()
  const run = running ? (await computer.poll())[0] : undefined
  assert.equal(!!run, running)
  if (run) await computer.report(run, [{ type: 'started', sessionId: '0b7d1c1e-aaaa-4bbb-8ccc-1234567890ab' }])
  const { db } = c.platform
  const turn = (await db.query<{ id: string }>('select id from bot_turns')).rows[0]?.id
  return {
    c, computer, run, db, entry,
    held: run ? [run.id] : [],
    ends: (logs = c.platform.logs) => logs.flatMap(({ event }) => (event === 'runs.stop_asked' || event === 'runs.turn_ended' ? [event] : [])),
    press: async (headers = c.headers) => (await c.app.request(`/api/bot/turns/${turn}/stop`, { method: 'POST', headers })).status,
    told: async () => (await computer.commands(run ? [run.id] : [])).flatMap(command => (command.type === 'stop' ? [command.runId] : [])),
    async look() {
      c.at(1000)
      await c.handle.look()
    },
  }
}

for (const running of [true, false]) for (const [cut, saved] of [['none', null], ['nothing saved', false], ['saved, answer lost', true]] as const) for (const by of ['a second press', 'the regular look'] as const) {
  if (by === 'the regular look' && saved === false) continue
  test(`stopping an answer that ${running ? 'runs' : 'waits'}, ${cut}: after ${by} its work ends, and the next question is taken`, async t => {
    const { c, computer, run, db, held, ends, press, told, look } = await answering(t, { running })
    const ended = running ? ['runs.stop_asked'] : ['runs.turn_ended']
    if (saved !== null) loseAnswer(db, saved)
    assert.equal(await press(), saved === null ? 204 : 500)
    assert.deepEqual(ends(), saved === null ? ended : [])
    if (by === 'a second press') assert.equal(await press(), 204)
    else await look()
    assert.deepEqual(ends(), ended)
    assert.deepEqual(await told(), held)
    assert.equal((await c.history()).filter(entry => entry.text === STOPPED).length, 1)

    await c.write('And the memo?')
    if (run) assert.equal(await computer.report(run, [{ type: 'stopped' }], 2), 200)
    await look()
    assert.equal((await computer.poll()).length, 1)
  })
}

test('another press and more looks after a stop change nothing', async t => {
  const { c, db, ends, press, look } = await answering(t)
  assert.equal(await press(), 204)
  const rows = async () => [ends(), (await db.query('select * from bot_turns')).rows]
  const before = await rows()
  const history = await c.history()
  c.at(5000)
  assert.equal(await press(), 204)
  await look()
  assert.deepEqual(await rows(), before)
  assert.deepEqual(await c.history(), history)
})

test('an answer that is finished stays finished after a press and a look', async t => {
  const { c, computer, run, ends, press, look } = await answering(t)
  assert.equal(await computer.report(run!, [{ type: 'done', text: 'Two things.', files: [] }], 2), 200)
  assert.equal(await press(), 204)
  await look()
  assert.deepEqual([ends(), await c.states()], [['runs.turn_ended'], ['done']])
  assert.equal((await c.history()).at(-1)?.text, 'Two things.')
})

test('a press from another account ends no work, before and after the stop is saved', async t => {
  const { c, db, ends, press, told } = await answering(t)
  const { headers } = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  assert.equal(await press(headers), 204)
  assert.deepEqual([ends(), await told(), await c.states()], [[], [], ['running']])
  loseAnswer(db, true)
  assert.equal(await press(), 500)
  assert.equal(await press(headers), 204)
  assert.deepEqual([ends(), await told(), await c.states()], [[], [], ['stopped']])
})

test('a stop counts as saved only for a stopped answer of the same account', async t => {
  const c = await chat(t)
  await c.computer('Office Mac')
  const ask = async () => {
    await c.write('What is waiting?')
    c.at(1000)
    const turn = await c.next()
    assert.ok(turn)
    return turn.id
  }
  const finished = await ask()
  assert.equal(await c.end(finished, { state: 'done', text: 'Two things.' }), true)
  const stopped = await ask()
  assert.equal(await c.end(stopped, { state: 'stopped' }), true)
  const turns = createTurns({ platform: c.platform } as unknown as TurnDeps)
  const { accountId: other } = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  const stop = (account: typeof other, turn: string) => c.db.tx(tx => turns.stop(tx, account, turn))
  assert.deepEqual([await stop(c.accountId, stopped), await stop(other, stopped), await stop(c.accountId, finished)], [true, false, false])
})

test('the regular look goes on to the next stopped answer after one that it could not end', async t => {
  const c = await chat(t)
  await c.computer('Office Mac')
  const stopped: string[] = []
  for (const text of ['What is waiting?', 'And the memo?']) {
    await c.write(text)
    c.at(1000)
    const turn = await c.next()
    assert.ok(turn)
    assert.equal(await c.end(turn.id, { state: 'stopped' }), true)
    stopped.push(turn.id)
  }
  const asked: string[] = []
  c.handle.connect({
    thinking: {
      questionPrefix: 'LEGAN_QUESTION:', waits: async () => null, queue: async () => null,
      working: async () => stopped.map(turn => ({ accountId: c.accountId, turn })),
      async stop(_accountId, turn) {
        asked.push(turn)
        if (asked.length === 1) throw new Error('The database is away.')
      },
    },
  })
  c.at(1000)
  await c.handle.look()
  assert.deepEqual(asked.toSorted(), stopped.toSorted())
  assert.deepEqual(c.platform.logs.filter(({ event }) => event === 'bot.end_stopped_failed').map(({ turnId }) => turnId), [asked[0]])
})

test('the regular look leaves an answer alone that nobody stopped', async t => {
  const { c, ends, told, look } = await answering(t)
  await look()
  assert.deepEqual([ends(), await c.states(), await told()], [[], ['running'], []])
})

for (const [what, path, states] of [
  ['the conversation', () => '/api/bot/entries', ['stopped']],
  ['one message', (entry: string) => `/api/bot/entries/${entry}`, ['stopped']],
  ['one day', () => `/api/bot/days/${AT.toISOString().slice(0, 10)}?zone=UTC`, ['stopped', 'stopped']],
] as const) test(`deleting ${what}, saved, answer lost: the regular look ends the work`, async t => {
  const { c, db, entry, held, ends, told, look } = await answering(t)
  loseAnswer(db, true)
  assert.equal((await c.app.request(path(entry), { method: 'DELETE', headers: c.headers })).status, 500)
  assert.deepEqual([ends(), await told(), await c.states()], [[], [], states])
  await look()
  assert.deepEqual(await told(), held)
})

test('/stop, saved, answer lost: the regular look ends the work', async t => {
  const { c, db, held, ends, told, look } = await answering(t)
  loseAnswer(db, true)
  await assert.rejects(c.write('/stop'), /answer was lost/)
  assert.deepEqual([ends(), await told(), await c.states()], [[], [], ['stopped']])
  await look()
  assert.deepEqual(await told(), held)
})

for (const [when, fail] of [['after a lost answer', (db: Db) => loseAnswer(db, true)], ['after a stop that failed', (db: Db) => failOnce(db, 2)]] as const) test(`an erase that ends with an error ${when} tells the computer to stop when it is run again`, async t => {
  const { c, held, ends, told } = await answering(t)
  const own = await testPlatform({ database: c.platform.database, start: c.platform.clock.now() })
  t.after(() => own.close())
  const handles: ModuleHandle[] = startModules(MODULES, own)
  const erase = () => eraseAccount({ db: own.db, log: own.log, files: c.platform.files }, handles, c.accountId, { settleMs: 0, stopMs: 0 })
  const stopBot = handles[MODULES.findIndex(module => module.name === 'bot')]?.erase?.stop
  assert.ok(stopBot)
  fail(own.db)
  await assert.rejects(async () => stopBot(c.accountId, 0), /answer was lost|database is away/)
  assert.deepEqual([ends(own.logs), await told(), await c.states()], [[], [], ['stopped']])
  await stopBot(c.accountId, 0)
  assert.deepEqual(await told(), held)
  await erase()
  assert.deepEqual(await c.states(), [])
})
