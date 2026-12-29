import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { startModules } from '../../platform/index.ts'
import { cutOff, eraseAccount, holdBack, outboxMessages, outboxTries, testPlatform } from '../../platform/testing/index.ts'
import { forgetEnds, forgetRuns, keptEvents } from '../runs/testing/kept.ts'
import { contentMark } from './mark.ts'
import { withFactory } from './testing/bench.ts'
import { REPO } from './testing/builds.ts'
import { COMMIT, MARKS, PLAN, setupReading, type Marks } from './testing/reading.ts'

const LOOKED = 'runs.files.looked'
const LEASE_MS = 61_000
const SLOW_MS = 3000
const NEWER: Marks = MARKS.map(({ path }) => ({ path, mark: 'there' }))
const QUIET = { kind: 'blueprint', title: 'Quiet hours', text: PLAN, why: 'x' }

type Bench = Awaited<ReturnType<typeof setupReading>>

const readWith = (files: Marks) => ({ repository: REPO, commit: COMMIT, files })
const soon = <T>(work: Promise<T>): Promise<T | 'waits'> => Promise.race([work, sleep(SLOW_MS, 'waits' as const)])
const records = async (t: Bench) => (await t.records.snapshot(t.person.accountId)).records
const messages = async (t: Bench) => (await outboxMessages(t.platform)).filter(({ topic }) => topic === LOOKED)
const suggestedText = async (t: Bench, text: string) => {
  const spec = await t.ask()
  await t.suggest(spec, { text }, 'BP-1')
  return { spec, id: (await t.suggestions()).find(item => item.run === spec.id)?.id ?? '' }
}
const duringPress = (t: Bench, work: () => Promise<void>) => t.inTx(async tx => {
  await tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [t.person.accountId])
  await work()
})

test('a chat ends while a press works, and the marks of its files come after the press, from a message that holds only ids', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  await t.use(spec, 'suggest_record', QUIET)
  await duringPress(t, async () => {
    assert.equal(await soon(t.tellEnd(spec, MARKS)), 200)
    assert.equal((await t.runs.get(t.person.accountId, spec.id as RunId))?.state, 'done')
  })
  assert.equal((await t.suggestions())[0]?.read, undefined)
  assert.deepEqual((await messages(t)).map(({ key, payload }) => [key, payload]), [[spec.id, { order: 'none', account: t.person.accountId, run: spec.id }]])
  await t.platform.outbox.drain()
  assert.deepEqual((await t.suggestions())[0]?.read, readWith(MARKS))
})

test('the reports of a chat are answered while one of its tools waits for a press', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  let said: ReturnType<typeof t.use> | undefined
  await duringPress(t, async () => {
    said = t.use(spec, 'suggest_record', QUIET)
    await sleep(100)
    assert.equal(await soon(t.tell(spec, [{ seq: 2, type: 'text', text: 'I look at it.' }])), 200)
    assert.equal((await t.suggestions()).length, 0)
  })
  assert.equal((await said)?.refused, false)
  assert.equal((await t.suggestions()).length, 1)
})

test('a chat ends without a message when its computer says nothing about files', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  await t.use(spec, 'suggest_record', QUIET)
  assert.equal(await t.tellEnd(spec, null), 200)
  assert.deepEqual(await messages(t), [])
})

test('a server that starts again writes the marks an earlier one left, and writes them once', async t => {
  const s = await setupReading()
  const spec = await s.ask()
  await s.use(spec, 'suggest_record', QUIET)
  const [made] = (await s.decide('accept', [{ suggestion: (await s.suggestions())[0]?.id ?? '' }])).body.results
  assert.equal(await s.tellEnd(spec, MARKS), 200)
  await cutOff(s.platform, LOOKED)
  await s.platform.outbox.drain()
  assert.equal((await s.suggestions())[0]?.read, undefined)
  s.platform.clock.advance(LEASE_MS)
  const next = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => next.close())
  startModules(withFactory(), next)
  await next.outbox.drain()
  assert.deepEqual((await s.suggestions())[0]?.read, readWith(MARKS))
  const blueprint = (await s.all('blueprints')).find(({ id }) => id === made?.record?.id) as { read?: unknown } | undefined
  assert.deepEqual(blueprint?.read, readWith(MARKS))
  const before = await records(s)
  await (await holdBack(s.platform, LOOKED, spec.id))()
  assert.deepEqual((await messages(s)).map(({ delivered }) => delivered), [false])
  s.platform.clock.advance(LEASE_MS)
  await s.platform.outbox.drain()
  assert.deepEqual((await messages(s)).map(({ delivered }) => delivered), [true])
  assert.deepEqual(await records(s), before)
})

test('marks whose writing fails half way are not there, and come whole with the next try', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  await t.use(spec, 'suggest_record', QUIET)
  await t.decide('accept', [{ suggestion: (await t.suggestions())[0]?.id ?? '' }], 'made')
  assert.equal(await t.tellEnd(spec, MARKS), 200)
  const before = await records(t)
  await t.crashAt('update factory_decisions', () => t.platform.outbox.drain())
  assert.deepEqual(await records(t), before)
  t.platform.clock.advance(LEASE_MS)
  await t.platform.outbox.drain()
  assert.deepEqual((await t.suggestions())[0]?.read, readWith(MARKS))
  assert.equal((await t.undo('made')).status, 200)
})

const changes = {
  'the person rejected the suggestion': async (t: Bench) => t.decide('reject', [{ suggestion: (await t.suggestions())[0]?.id ?? '' }]),
  'the suggestion is gone': async (t: Bench) => t.records.mutate(t.person.accountId, 'server:factory', [{ mutationId: 'factory:gone', collection: 'factorySuggestions', id: (await t.suggestions())[0]?.id ?? '', op: 'delete' }]),
  'the project was deleted': async (t: Bench) => t.sync(t.person, { mutationId: 'gone', collection: 'projects', id: 'portal', op: 'delete' }),
  'the chat was deleted': async (t: Bench) => t.sync(t.person, { mutationId: 'gone', collection: 'agentSessions', id: 'chat', op: 'delete' }),
  'the Factory was turned off': async (t: Bench) => t.turn(t.person, false),
  'the end of the chat is no longer kept': async (t: Bench) => forgetEnds(t.platform.db),
  'the job of the chat is no longer kept': async (t: Bench) => forgetRuns(t.platform.db),
} as const

for (const [what, change] of Object.entries(changes)) {
  test(`the message about the files of a chat ends quietly when ${what} in the meantime`, async () => {
    const t = await setupReading()
    const spec = await t.ask()
    await t.use(spec, 'suggest_record', QUIET)
    assert.equal(await t.tellEnd(spec, MARKS), 200)
    await change(t)
    const before = await records(t)
    await t.platform.outbox.drain()
    if (/no longer kept|rejected|is gone/.test(what)) assert.deepEqual(await records(t), before)
    assert.deepEqual(await outboxTries(t.platform, [LOOKED]), [{ topic: LOOKED, attempts: 1, delivered: true }])
  })
}

test('the clean-up of streamed text keeps the end of a chat, so its marks still come', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  await t.use(spec, 'suggest_record', QUIET)
  const pieces = ['I ', 'look ', 'at it.'].map((text, i) => ({ seq: i + 2, type: 'textDelta', id: 'said', text }))
  assert.equal(await t.tell(spec, [...pieces, { seq: 5, type: 'text', id: 'said', text: 'I look at it.' }, { seq: 6, type: 'done', text: 'Look at it.', read: { files: MARKS } }]), 200)
  await t.runs.sweep()
  assert.deepEqual(await keptEvents(t.platform.db, spec.id), ['started', 'textDelta', 'text', 'done'])
  await t.platform.outbox.drain()
  assert.deepEqual((await t.suggestions())[0]?.read, readWith(MARKS))
})

test('the marks of an earlier turn that come late leave the suggestion that a newer turn changed as it is', async () => {
  const t = await setupReading()
  const first = await t.ask()
  await t.use(first, 'suggest_record', QUIET)
  const [{ id } = { id: '' }] = await t.suggestions()
  assert.equal(await t.tellEnd(first, MARKS), 200)
  const release = await holdBack(t.platform, LOOKED, first.id)
  t.platform.clock.advance(1000)
  const second = await t.ask()
  await t.use(second, 'suggest_record', { ...QUIET, text: `${PLAN} Then stop.`, replaces: id })
  await t.end(second, NEWER)
  const newest = await records(t)
  assert.deepEqual((await t.suggestions()).map(item => item.read), [readWith(NEWER)])
  await release()
  await t.platform.outbox.drain()
  assert.deepEqual((await messages(t)).map(({ delivered }) => delivered), [true, true])
  assert.deepEqual(await records(t), newest)
})

test('a blueprint keeps the marks of the newest turn the person accepted, also when those of an earlier turn come later', async () => {
  const t = await setupReading()
  const first = await suggestedText(t, PLAN)
  await t.decide('accept', [{ suggestion: first.id }])
  assert.equal(await t.tellEnd(first.spec, MARKS), 200)
  const release = await holdBack(t.platform, LOOKED, first.spec.id)
  t.platform.clock.advance(1000)
  const second = await suggestedText(t, `${PLAN} Then stop.`)
  await t.decide('accept', [{ suggestion: second.id }])
  await t.end(second.spec, NEWER)
  const marks = async () => ((await t.readBlueprint()) as { read?: unknown }).read
  assert.deepEqual(await marks(), readWith(NEWER))
  await release()
  await t.platform.outbox.drain()
  assert.deepEqual(await marks(), readWith(NEWER))
  assert.deepEqual((await t.suggestions()).find(item => item.id === first.id)?.read, readWith(MARKS))
})

test('a suggestion that is accepted after the chat ends and before its marks come can still be undone', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  await t.use(spec, 'suggest_record', QUIET)
  await t.suggest(spec, { text: PLAN }, 'BP-1')
  assert.equal(await t.tellEnd(spec, MARKS), 200)
  const before = (await t.all('blueprints')).length
  await t.decide('accept', (await t.suggestions()).map(({ id }) => ({ suggestion: id })), 'late')
  assert.equal((await t.all('blueprints')).length, before + 1)
  await t.platform.outbox.drain()
  assert.deepEqual((await t.all('blueprints')).map(item => (item as { read?: unknown }).read), [readWith(MARKS), readWith(MARKS)])
  assert.equal((await t.undo('late')).status, 200)
  assert.equal((await t.all('blueprints')).length, before)
})

test('a suggestion that was accepted and undone before its marks come has them afterwards, and no blueprint is changed', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  await t.use(spec, 'suggest_record', QUIET)
  assert.equal(await t.tellEnd(spec, MARKS), 200)
  const before = await t.all('blueprints')
  await t.decide('accept', (await t.suggestions()).map(({ id }) => ({ suggestion: id })), 'early')
  assert.equal((await t.undo('early')).status, 200)
  await t.platform.outbox.drain()
  assert.deepEqual((await t.suggestions()).map(({ state, read }) => [state, read]), [['open', readWith(MARKS)]])
  assert.deepEqual(await t.all('blueprints'), before)
})

test('a suggestion that the person read before its marks came can be accepted after them, with the marks', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  await t.use(spec, 'suggest_record', QUIET)
  assert.equal(await t.tellEnd(spec, MARKS), 200)
  const [{ id, record } = { id: '', record: null }] = await t.suggestions()
  await t.platform.outbox.drain()
  const [result] = (await t.decide('accept', [{ suggestion: id, seen: contentMark(record) }])).body.results
  assert.equal(result?.outcome, 'accepted')
  const blueprint = (await t.all('blueprints')).find(item => item.id === result?.record?.id) as { read?: unknown } | undefined
  assert.deepEqual(blueprint?.read, readWith(MARKS))
})

test('a build that is pressed after the chat ends and before its marks come starts, and the marks change neither the build nor the approval', async () => {
  const t = await setupReading()
  const { spec, id } = await suggestedText(t, PLAN)
  assert.equal(await t.tellEnd(spec, MARKS), 200)
  await t.decide('accept', [{ suggestion: id }])
  const { approved } = await t.readBlueprint()
  const release = await holdBack(t.platform, LOOKED, spec.id)
  assert.equal((await t.press('go')).status, 200)
  const pressed = [await t.order(), await t.attempt(1)]
  assert.equal(((await t.readBlueprint()) as { read?: unknown }).read, undefined)
  await release()
  await t.platform.outbox.drain()
  const after = await t.readBlueprint()
  assert.deepEqual([after.approved, (after as { read?: unknown }).read], [approved, readWith(MARKS)])
  assert.deepEqual([await t.order(), await t.attempt(1)], pressed)
})

test('the message about the files of a chat goes with the account', async t => {
  const s = await setupReading()
  const spec = await s.ask()
  await s.use(spec, 'suggest_record', QUIET)
  assert.equal(await s.tellEnd(spec, MARKS), 200)
  assert.equal((await messages(s)).length, 1)
  const own = await testPlatform({ database: s.platform.database })
  t.after(() => own.close())
  await eraseAccount({ db: own.db, log: own.log, files: s.platform.files }, startModules(withFactory(), own), s.person.accountId, { settleMs: 0, stopMs: 0 })
  assert.deepEqual(await messages(s), [])
})
