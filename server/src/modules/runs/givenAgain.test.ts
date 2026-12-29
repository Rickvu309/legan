import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { newAccount, setup } from './testing/setup.ts'

type Mark = boolean | null
type Desk = Awaited<ReturnType<typeof desk>>
type Taken = { id: RunId; token: string; lease: string; sessionId: string }

const YES = true
const NO = false
const UNKNOWN = null
const KEPT: [Mark, Mark][] = [[NO, UNKNOWN], [YES, YES], [UNKNOWN, UNKNOWN]]
const given = (mark: Mark) => (mark === null ? {} : { usedWeb: mark })

async function desk() {
  const s = await setup()
  const accountId = newAccount()
  const { token } = await s.pair(accountId, 'Laptop')
  const claim = async (id: RunId, sessionId: string, by = token): Promise<Taken> => {
    const [spec] = await s.claim(by)
    assert.equal(spec?.id, id)
    return { id, sessionId, token: by, lease: spec!.leaseToken }
  }
  const take = async (sessionId = `ses-${randomUUID()}`) => claim((await s.start(accountId, { sessionId })).id, sessionId)
  const say = async (run: Taken, events: object[]) => assert.equal((await s.report(run.token, run.id, run.lease, events)).status, 200)
  const state = async (id: RunId) => (await s.runs.get(accountId, id))?.state
  const leaseEnds = async () => {
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
  }
  const kept = async (id: RunId) => {
    const { rows } = await s.platform.db.query<{ used_web: Mark; given_again: boolean }>('select used_web, given_again from runs_runs where id = $1', [id])
    assert.equal((await s.runs.usedWeb(accountId, [id])).get(id), rows[0]!.used_web)
    return [rows[0]!.given_again, rows[0]!.used_web]
  }
  return { ...s, accountId, token, claimBy: claim, take, say, state, leaseEnds, kept }
}

const ends = async (s: Desk, run: Taken, mark: Mark) => {
  await s.say(run, [{ seq: 1, type: 'done', text: 'Done.', ...given(mark) }])
  assert.equal(await s.state(run.id), 'done')
}

async function backInLine(s: Desk): Promise<Taken> {
  const run = await s.take()
  await s.leaseEnds()
  assert.equal(await s.state(run.id), 'queued')
  return run
}

async function toItsComputer(s: Desk): Promise<Taken> {
  const run = await s.take()
  await s.say(run, [])
  s.platform.clock.advance(1000)
  return s.claimBy(run.id, run.sessionId)
}

async function toAnother(s: Desk): Promise<Taken> {
  const run = await backInLine(s)
  const { token } = await s.pair(s.accountId, 'Studio')
  return s.claimBy(run.id, run.sessionId, token)
}

async function toItsComputerThenAnother(s: Desk): Promise<Taken> {
  const run = await toItsComputer(s)
  await s.leaseEnds()
  assert.equal(await s.state(run.id), 'queued')
  const { token } = await s.pair(s.accountId, 'Studio')
  return s.claimBy(run.id, run.sessionId, token)
}

async function afterGoneConversation(s: Desk): Promise<Taken> {
  const first = await s.take()
  await s.say(first, [{ seq: 1, type: 'started', sessionId: `agent-${randomUUID()}` }, { seq: 2, type: 'done', text: 'Noted.', ...given(NO) }])
  const run = await s.take(first.sessionId)
  await s.say(run, [{ seq: 1, type: 'failed', reason: 'conversation_gone', error: 'Gone', ...given(YES) }])
  assert.equal(await s.state(run.id), 'queued')
  return s.claimBy(run.id, run.sessionId)
}

const AGAIN = {
  'to the same computer': toItsComputer,
  'to another computer': toAnother,
  'to the same computer and then to another': toItsComputerThenAnother,
  'after its conversation is gone': afterGoneConversation,
}

for (const [how, again] of Object.entries(AGAIN)) {
  test(`a run given out again ${how} keeps a yes, and a no is stored as not known`, async () => {
    for (const [mark, stored] of KEPT) {
      const s = await desk()
      const run = await again(s)
      await ends(s, run, mark)
      assert.deepEqual(await s.kept(run.id), [true, stored], String(mark))
    }
  })
}

test('a late ending of a run given out again keeps a yes, and a no is stored as not known', async () => {
  for (const [mark, stored] of KEPT) {
    const s = await desk()
    const run = await toItsComputer(s)
    await s.say(run, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])
    await s.leaseEnds()
    assert.equal(await s.state(run.id), 'lost')
    await s.start(s.accountId, { sessionId: run.sessionId })
    await s.say(run, [{ seq: 2, type: 'done', text: 'Done.', ...given(mark) }])
    assert.equal(await s.state(run.id), 'lost')
    assert.deepEqual(await s.kept(run.id), [true, stored], String(mark))
  }
})

test('a run given out once keeps the mark it ends with', async () => {
  for (const mark of [NO, YES, UNKNOWN]) {
    const s = await desk()
    const run = await s.take()
    s.platform.clock.advance(1000)
    assert.deepEqual(await s.claim(s.token, [run.id]), [])
    await ends(s, run, mark)
    assert.deepEqual(await s.kept(run.id), [false, mark], String(mark))
  }
})

test('a run its computer goes on with from the line was given out once and keeps its mark', async () => {
  const s = await desk()
  const run = await backInLine(s)
  await ends(s, run, NO)
  assert.deepEqual(await s.kept(run.id), [false, NO])
})

test('a run that went lost and comes back was given out once and keeps its mark', async () => {
  const s = await desk()
  const run = await s.take()
  await s.say(run, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])
  await s.leaseEnds()
  assert.equal(await s.state(run.id), 'lost')
  await s.say(run, [{ seq: 2, type: 'done', text: 'Done.', ...given(NO) }])
  assert.equal(await s.state(run.id), 'done')
  assert.deepEqual(await s.kept(run.id), [false, NO])
})

test('an update of the result text preserves web use and reassignment', async () => {
  const s = await desk()
  const run = await toAnother(s)
  await ends(s, run, YES)
  const updated = await s.platform.db.query('update runs_runs set result_text = $2 where id = $1', [run.id, 'The report is ready.'])
  assert.equal(updated.rowCount, 1)
  assert.deepEqual(await s.kept(run.id), [true, YES])
})
