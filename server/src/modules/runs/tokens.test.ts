import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { TokenCounts, TokenWeek } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { account, bench, OTHER, REPO, SHARED, type Paired } from './testing/router.ts'
import { ownTokens, reportedTokens, type JobBefore, type Reported } from './tokens.ts'

type Four = [number, number, number, number]
type Ending = { type: string; tokens?: Reported; costUsd?: number }

const counts = ([fresh, cached, written, output]: Four): TokenCounts => ({ fresh, cached, written, output })
const total = (models: Record<string, Four>) => ({ total: Object.fromEntries(Object.entries(models).map(([model, four]) => [model, counts(four)])) })
const four = (own: Record<string, TokenCounts> | null) => own && Object.fromEntries(Object.entries(own).map(([model, { fresh, cached, written, output }]) => [model, [fresh, cached, written, output]]))

const before = (...jobs: [Record<string, Four> | null, 'finished' | 'cut', 'began'?][]): JobBefore[] =>
  jobs.map(([models, how, began]) => ({ began: began === 'began', finished: how === 'finished', cost: null, total: models && total(models).total }))
const own = (models: Record<string, Four>, jobs: JobBefore[], { agent = 'claude', turn }: { agent?: string; turn?: Four } = {}) =>
  four(ownTokens({ ...total(models), ...(turn && { turn: counts(turn) }) }, { agent, resumed: true, before: jobs }))

const recorded = (name: string): Ending[] => (JSON.parse(readFileSync(new URL('../../../../runner/fixtures/events.json', import.meta.url), 'utf8')) as Record<string, Ending[]>)[name]!.filter(({ type }) => type === 'done' || type === 'failed')

function replayed(name: string, agent: string) {
  const jobs: JobBefore[] = []
  return recorded(name).map(({ type, tokens }, i) => {
    const mine = ownTokens(tokens!, { agent, resumed: i > 0, before: jobs })
    jobs.unshift({ began: i === 0, finished: type === 'done', cost: null, total: tokens!.total })
    return mine && Object.values(four(mine)!)[0]
  })
}

test('the recorded conversations give every turn its own tokens, also the one that was stopped and the one after it', () => {
  assert.deepEqual(replayed('continued.jsonl', 'claude'), [[2, 0, 2604, 4], [4, 2603, 18, 5], [4, 2621, 19, 11], [4, 2640, 29, 802], [4, 2669, 1028, 4]])
  assert.deepEqual(replayed('codex-continued.jsonl', 'codex'), [[900, 100, 0, 10], [1800, 200, 0, 20], [6300, 700, 0, 70], [4500, 500, 0, 50]])
})

test('a total that is smaller than before, or that misses a model, is a fresh start', () => {
  assert.deepEqual(own({ opus: [5, 5, 5, 5] }, before([{ opus: [9, 1, 1, 1] }, 'finished'])), { opus: [5, 5, 5, 5] })
  assert.deepEqual(own({ opus: [5, 5, 5, 5] }, before([{ opus: [1, 1, 1, 1], haiku: [1, 0, 0, 1] }, 'finished'])), { opus: [5, 5, 5, 5] })
  assert.deepEqual(own({ opus: [5, 5, 5, 5], haiku: [2, 0, 0, 2] }, before([{ opus: [1, 1, 1, 1] }, 'finished'])), { opus: [4, 4, 4, 4], haiku: [2, 0, 0, 2] })
})

test('Codex has one total for the conversation, so the difference goes to the model of the job', () => {
  assert.deepEqual(own({ luna: [3000, 300, 0, 30] }, before([{ sol: [1000, 100, 0, 10] }, 'finished']), { agent: 'codex' }), { luna: [2000, 200, 0, 20] })
  assert.deepEqual(own({ luna: [3000, 300, 0, 30] }, before([{ luna: [1000, 100, 0, 10] }, 'cut']), { agent: 'codex' }), { luna: [2000, 200, 0, 20] })
  assert.deepEqual(own({ luna: [300, 300, 0, 30] }, before([{ sol: [1000, 100, 0, 10] }, 'finished']), { agent: 'codex' }), { luna: [300, 300, 0, 30] })
})

test('without the total of the job directly before, the job is unknown', () => {
  assert.equal(own({ opus: [9, 9, 9, 9] }, []), null)
  assert.equal(own({ opus: [9, 9, 9, 9] }, before([null, 'cut'], [{ opus: [1, 1, 1, 1] }, 'finished'])), null)
  assert.equal(own({ luna: [9, 9, 9, 9] }, before([null, 'cut'], [{ luna: [1, 1, 1, 1] }, 'finished']), { agent: 'codex' }), null)
})

test('a turn whose total did not grow is unknown, never zero', () => {
  assert.equal(own({ opus: [9, 9, 9, 9] }, before([{ opus: [9, 9, 9, 9] }, 'finished'])), null)
  assert.equal(ownTokens(total({ opus: [0, 0, 0, 0] }), { agent: 'claude', resumed: false, before: [] }), null)
})

test('after a stopped turn, the turn’s own count says whether the total holds the stopped one', () => {
  const finished: Record<string, Four> = { haiku: [2, 0, 6859, 38] }
  const kept = own({ haiku: [14, 27768, 7136, 167] }, before([{ haiku: [6, 6858, 6883, 16] }, 'cut'], [{ haiku: [2, 0, 6859, 3] }, 'finished']), { turn: [8, 20910, 253, 151] })
  const forgotten = own({ haiku: [10, 21057, 7130, 187] }, before([{ haiku: [6, 6859, 6918, 59] }, 'cut'], [finished, 'finished']), { turn: [8, 21057, 271, 149] })
  assert.deepEqual([kept, forgotten], [{ haiku: [8, 20910, 253, 151] }, { haiku: [8, 21057, 271, 149] }])
  const stopped = before([{ haiku: [6, 6859, 6918, 59] }, 'cut'], [finished, 'finished'])
  assert.equal(own({ haiku: [10, 21057, 7130, 187] }, stopped), null)
  assert.equal(own({ haiku: [10, 21057, 7130, 187] }, stopped, { turn: [1, 2, 3, 4] }), null)
  assert.deepEqual(own({ haiku: [10, 21057, 7130, 50] }, stopped), { haiku: [8, 21057, 271, 12] })
  assert.equal(own({ haiku: [10, 21057, 7130, 50] }, before([{ haiku: [6, 6859, 6918, 59] }, 'cut'], [null, 'cut'], [finished, 'finished'])), null)
  assert.deepEqual(own({ haiku: [4, 9, 9, 9] }, before([{ haiku: [2, 1, 1, 20] }, 'cut', 'began'])), { haiku: [4, 9, 9, 9] })
})

test('of several stopped turns the total may hold any, and a turn that fits none of them is unknown', () => {
  const twice = before([{ haiku: [30, 0, 0, 1] }, 'cut'], [{ haiku: [10, 0, 0, 1] }, 'cut', 'began'])
  assert.deepEqual(own({ haiku: [15, 0, 0, 2] }, twice, { turn: [5, 0, 0, 1] }), { haiku: [5, 0, 0, 1] })
  assert.deepEqual(own({ haiku: [35, 0, 0, 2] }, twice, { turn: [5, 0, 0, 1] }), { haiku: [5, 0, 0, 1] })
  assert.deepEqual(own({ haiku: [5, 0, 0, 1] }, twice, { turn: [5, 0, 0, 1] }), { haiku: [5, 0, 0, 1] })
  assert.equal(own({ haiku: [15, 0, 0, 2] }, twice, { turn: [7, 0, 0, 1] }), null)
  assert.equal(own({ haiku: [5, 0, 0, 1] }, twice, { turn: [7, 0, 0, 1] }), null)
  assert.equal(own({ haiku: [15, 0, 0, 2] }, twice), null)
})

test('a total that began again and grew past the old one is the turn’s own when the turn says so', () => {
  const ten = before([{ haiku: [10, 0, 0, 1] }, 'finished'])
  assert.deepEqual(own({ haiku: [25, 0, 0, 3] }, ten, { turn: [25, 0, 0, 3] }), { haiku: [25, 0, 0, 3] })
  assert.deepEqual(own({ haiku: [25, 0, 0, 3] }, ten, { turn: [15, 0, 0, 2] }), { haiku: [15, 0, 0, 2] })
  assert.deepEqual(own({ haiku: [25, 0, 0, 3] }, ten, { turn: [4, 0, 0, 1] }), { haiku: [15, 0, 0, 2] })
  assert.equal(own({ haiku: [5, 0, 0, 1] }, ten, { turn: [4, 0, 0, 1] }), null)
})

test('a report that is no count is left out', () => {
  const sound = { fresh: 1, cached: 2, written: 3, output: 4 }
  assert.deepEqual(reportedTokens({ total: { opus: sound }, turn: 'many' }), { total: { opus: sound }, turn: undefined })
  const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`m${i}`, sound]))
  for (const wrong of [undefined, null, 7, 'many', {}, { total: {} }, { total: many }, { total: { opus: null } }, { total: { opus: { ...sound, output: -1 } } }, { total: { opus: { ...sound, output: 1.5 } } }, { total: { opus: { ...sound, output: 1e13 } } }, { total: { 'o\npus': sound } }, { total: { ['o'.repeat(101)]: sound } }]) assert.equal(reportedTokens(wrong), null, JSON.stringify(wrong))
})

const DONE = { type: 'done', text: 'Done.' }
const reported = (all: Four, turn?: Four) => ({ tokens: { ...total({ haiku: all }), ...(turn && { turn: counts(turn) }) } })
const ended = (n: number) => ({ ...DONE, tokens: total({ haiku: [n, 0, 0, n] }) })

async function desk(options?: Parameters<typeof bench>[0]) {
  const s = await bench(options)
  const on = await s.computer('Desk')
  const job = async (sessionId: string, last: object, more: Parameters<typeof s.start>[0] = {}, at: Paired = on) => {
    const { id } = await s.start({ sessionId, ...more })
    const spec = (await s.claim(at)).find(one => one.id === id)
    assert.ok(spec)
    await s.finish(at, id, spec.leaseToken, last)
    const { tokens, costUsd } = await s.run(id)
    return { id, lease: spec.leaseToken, tokens, costUsd }
  }
  const week = async (query: string) => {
    const res = await s.request('GET', `/api/runs/tokens?${query}`, { headers: s.person.headers })
    return { status: res.status, body: await res.json() as TokenWeek }
  }
  return { ...s, on, job, week }
}

const shown = (model: string, all: Four) => [{ model, ...counts(all) }]

test('each job of a conversation stores its own tokens, and an ending that arrives twice counts once', async () => {
  const s = await desk()
  const first = await s.job('talk', { ...DONE, tokens: total({ haiku: [10, 0, 100, 5] }) })
  assert.deepEqual(first.tokens, shown('haiku', [10, 0, 100, 5]))
  const second = await s.job('talk', { ...DONE, tokens: total({ haiku: [14, 90, 120, 9] }) })
  assert.deepEqual(second.tokens, shown('haiku', [4, 90, 20, 4]))
  await s.finish(s.on, second.id, second.lease, { ...DONE, tokens: total({ haiku: [14, 90, 120, 9] }) })
  assert.deepEqual((await s.run(second.id)).tokens, second.tokens)
  assert.deepEqual((await s.record(s.person.accountId, 'agentRuns', second.id))?.['tokens'], second.tokens)
  assert.equal((await s.job('talk', DONE)).tokens, null)
  assert.equal((await s.job('talk', { ...DONE, tokens: total({ haiku: [40, 200, 200, 30] }) })).tokens, null)
  assert.deepEqual((await s.job('talk', { type: 'failed', error: 'Limit.', tokens: total({ haiku: [41, 210, 201, 33] }) })).tokens, shown('haiku', [1, 10, 1, 3]))
  assert.deepEqual((await s.job('talk', { type: 'stopped', tokens: total({ haiku: [45, 220, 210, 40] }) })).tokens, null)
})

test('a job whose check ran over time was cut, so the next job is counted by its own turn', async () => {
  const s = await desk()
  const cut = { ...DONE, unchecked: true, ...reported([6, 6859, 6918, 59]) }
  const next = { ...DONE, ...reported([10, 21057, 7130, 187], [8, 21057, 271, 149]) }
  await s.job('cut', { ...DONE, ...reported([2, 0, 6859, 38], [2, 0, 6859, 38]) })
  await s.job('cut', cut)
  assert.deepEqual((await s.job('cut', next)).tokens, shown('haiku', [8, 21057, 271, 149]))
  await s.job('printed', { ...DONE, ...reported([2, 0, 6859, 38], [2, 0, 6859, 38]) })
  await s.job('printed', { ...cut, finished: true })
  assert.deepEqual((await s.job('printed', { ...DONE, ...reported([10, 21057, 7130, 187]) })).tokens, shown('haiku', [4, 14198, 212, 128]))
})

test('the job before is one that a computer took in this conversation, also when it never answered', async () => {
  const s = await desk()
  await s.job('talk', ended(10))
  await s.runs.stop(s.person.accountId, (await s.start({ sessionId: 'talk' })).id)
  assert.deepEqual((await s.job('talk', ended(14))).tokens, shown('haiku', [4, 0, 0, 4]), 'a job stopped in line used nothing')
  const { id } = await s.start({ sessionId: 'talk' })
  const [spec] = await s.claim(s.on)
  assert.equal((await s.report(s.on.token, id, spec!.leaseToken, [{ seq: 1, type: 'failed', error: 'It closed.' }])).status, 200)
  assert.equal((await s.job('talk', ended(20))).tokens, null, 'a job that a computer took may have used something')
  const later = await s.start({ sessionId: 'talk' })
  const [mine] = await s.claim(s.on)
  await s.platform.db.query('update runs_runs set n = n + 1000 where session_id = $1 and id <> $2', ['talk', later.id])
  await s.finish(s.on, later.id, mine!.leaseToken, ended(26))
  assert.equal((await s.run(later.id)).tokens, null, 'a job that came later is not the one before')
})

test('the tokens of a job are kept once, not in its events too', async () => {
  const s = await desk()
  await s.job('talk', { ...DONE, tokens: total({ haiku: [10, 0, 100, 5] }) })
  const { rows } = await s.platform.db.query<{ type: string; tokens: boolean }>("select type, data ? 'tokens' as tokens from runs_events order by seq")
  assert.deepEqual(rows, [{ type: 'started', tokens: false }, { type: 'done', tokens: false }])
})

test('a week leaves out Factory work that uses no AI program', async () => {
  const s = await desk()
  const query = `from=${s.platform.clock.now().toISOString().slice(0, 10)}&zone=UTC`
  const { id } = await s.job('talk', { ...DONE, tokens: total({ haiku: [10, 0, 100, 5] }) })
  assert.equal((await s.week(query)).body.rows.length, 1)
  await s.platform.db.query(`update runs_runs set work = '{"action":"checks"}' where id = $1`, [id])
  assert.deepEqual((await s.week(query)).body.rows, [])
})

test('in the recorded conversation, whose total holds the stopped turn, the job after it has its own cost', async () => {
  const s = await desk()
  const costs: (number | null)[] = []
  for (const ending of recorded('continued.jsonl')) costs.push((await s.job('talk', ending)).costUsd)
  assert.deepEqual(costs, [0.0003277, 0.00003118, 0.00003449, 0.00043142, 0.00015759])
})

const STOPPED = [{ ...DONE, costUsd: 0.00087658, tokens: total({ haiku: [2, 0, 6859, 38] }) }, { type: 'stopped', costUsd: 0.00096344, tokens: total({ haiku: [6, 6859, 6918, 59] }) }]

async function costAfter(earlier: object[], next: object) {
  const s = await desk()
  for (const ending of earlier) await s.job('talk', ending)
  return (await s.job('talk', { ...DONE, ...next })).costUsd
}

test('when the next total has forgotten the stopped turn, the job after it still has its own cost', async () => {
  const next = { costUsd: 0.00119632, tokens: { ...total({ haiku: [10, 21057, 7130, 187] }), turn: counts([8, 21057, 271, 149]) } }
  assert.equal(await costAfter(STOPPED, next), 0.00031974)
  assert.equal(await costAfter([STOPPED[1]!], { costUsd: 0.00031974, tokens: { ...total({ haiku: [8, 21057, 271, 149] }), turn: counts([8, 21057, 271, 149]) } }), 0.00031974)
})

test('when nothing tells whether the total holds the stopped turn, the job after it has no cost', async () => {
  const [done, stopped] = STOPPED
  const costUsd = 0.00119632
  const tokens = total({ haiku: [10, 21057, 7130, 187] })
  assert.equal(await costAfter(STOPPED, { costUsd, tokens }), null)
  assert.equal(await costAfter(STOPPED, { costUsd }), null)
  assert.equal(await costAfter([done!, { type: 'stopped' }], { costUsd, tokens }), null)
  assert.equal(await costAfter([done!, { ...stopped, costUsd: undefined }], { costUsd: 0.00128318, tokens: { ...total({ haiku: [14, 27916, 7189, 208] }), turn: counts([8, 21057, 271, 149]) } }), null)
})

test('the job after a draft whose check ran over time has its own calculated cost, or none', async () => {
  const [done, { tokens, costUsd }] = [STOPPED[0]!, STOPPED[1]!]
  const draft = { ...DONE, unchecked: true, costUsd, tokens }
  const mine: Four = [8, 21050, 272, 149]
  const forgotten = { costUsd: 0.00119638, ...reported([10, 21050, 7131, 187], mine) }
  const kept = { costUsd: 0.00128324, ...reported([14, 27909, 7190, 208], mine) }
  for (const next of [forgotten, kept]) assert.equal(await costAfter([done, draft], next), 0.0003198)
  assert.equal(await costAfter([done, { ...draft, finished: true }], { ...kept, ...reported([14, 27909, 7190, 208]) }), 0.0003198)
  assert.equal(await costAfter([done, draft], { ...forgotten, ...reported([10, 21050, 7131, 187]) }), null)
  assert.equal(await costAfter([done, { ...draft, tokens: undefined }], forgotten), null)
  assert.equal(await costAfter([done, { ...draft, costUsd: undefined }], kept), null)
})

test('after a stopped first job, a larger total that has forgotten it is the whole calculated cost, or none', async () => {
  const larger: Four = [8, 90000, 7860, 60]
  assert.equal(await costAfter([STOPPED[1]!], { costUsd: 0.0019133, ...reported(larger, larger) }), 0.0019133)
  assert.equal(await costAfter([STOPPED[1]!], { costUsd: 0.0019133, ...reported(larger) }), null)
})

test('a total that began again is the whole calculated cost, also when it is higher than before', async () => {
  const oneLower: Four = [1, 90000, 7860, 40]
  const larger: Four = [8, 90000, 7860, 60]
  for (const turn of [oneLower, undefined]) assert.equal(await costAfter(STOPPED, { costUsd: 0.0019026, ...reported(oneLower, turn) }), 0.0019026)
  assert.equal(await costAfter([STOPPED[0]!], { costUsd: 0.0019133, ...reported(larger, larger) }), 0.0019133)
})

test('after a finished job, a smaller total that does not match the turn has no cost', async () => {
  assert.equal(await costAfter([STOPPED[0]!], { costUsd: 0.0007661, ...reported([1, 0, 6000, 32], [1, 0, 5000, 20]) }), null)
})

test('after a finished job that reported tokens but no cost, the next job has no cost', async () => {
  const silent = { ...STOPPED[0]!, costUsd: undefined }
  assert.equal(await costAfter([silent], { costUsd: 0.00119638, ...reported([10, 21050, 7131, 187], [8, 21050, 272, 149]) }), null)
})

test('when earlier totals with the same tokens cost different amounts, the next job has its tokens but no cost', async () => {
  const s = await desk()
  const { tokens } = STOPPED[0]!
  await s.job('talk', STOPPED[0]!)
  await s.job('talk', { type: 'stopped', costUsd: 0.00096344, tokens })
  const next = await s.job('talk', { ...DONE, costUsd: 0.00119638, ...reported([10, 21050, 7131, 187], [8, 21050, 272, 149]) })
  assert.deepEqual([next.tokens, next.costUsd], [shown('haiku', [8, 21050, 272, 149]), null])
})

test('a conversation that moves to another program starts from zero there', async () => {
  const s = await desk()
  await s.job('talk', { ...DONE, tokens: total({ haiku: [10, 0, 100, 5] }) })
  const { source } = await s.keyOf(s.on, 'codex')
  const { id } = await s.start({ sessionId: 'talk', pick: { source } })
  const [spec] = await s.claim(s.on)
  assert.equal((await s.report(s.on.token, id, spec!.leaseToken, [{ seq: 1, type: 'started', sessionId: 'codex-thread-1' }, { seq: 2, ...DONE, tokens: total({ luna: [500, 50, 0, 7] }) }])).status, 200)
  assert.deepEqual((await s.run(id)).tokens, shown('luna', [500, 50, 0, 7]))
})

test('a report with impossible numbers ends the job all the same, without tokens', async () => {
  const s = await desk()
  const { id, tokens } = await s.job('talk', { ...DONE, tokens: { total: { haiku: { fresh: -5 } } } })
  assert.deepEqual([(await s.run(id)).state, tokens], ['done', null])
})

const row = (day: string, machine: string, source: string, model: string | null, all: Four, notCounted = 0) => ({ day, machine, agent: 'claude', kind: 'chat', source, label: 'm•••@e•••.com', model, ...counts(all), notCounted })

test('a planted week adds up by day, computer, kind, account and model, and says which jobs were not counted', async () => {
  const s = await desk({ start: new Date('2026-12-21T10:00:00Z') })
  const laptop = await s.computer('Laptop', [account('claude', OTHER)])
  await s.set({ machine: s.on.machineId })
  await s.job('talk', { ...DONE, tokens: total({ haiku: [10, 0, 100, 5], opus: [1, 1, 1, 1] }) })
  await s.job('talk', { ...DONE, tokens: total({ haiku: [14, 90, 120, 9], opus: [1, 1, 1, 1] }) })
  await s.job('mute', DONE)
  s.platform.clock.advance(24 * 60 * 60_000)
  const elsewhere = `claude/mark/${OTHER}`
  await s.poll(laptop)
  await s.job('else', { ...DONE, tokens: total({ haiku: [7, 0, 0, 3] }) }, { pick: { source: elsewhere } }, laptop)
  const { status, body } = await s.week('from=2026-12-21&zone=UTC')
  assert.equal(status, 200)
  assert.deepEqual([body.from, body.first?.slice(0, 10)], ['2026-12-21', '2026-12-21'])
  assert.deepEqual(body.rows, [
    row('2026-12-21', s.on.machineId, SHARED, 'haiku', [14, 90, 120, 9]),
    row('2026-12-21', s.on.machineId, SHARED, 'opus', [1, 1, 1, 1]),
    row('2026-12-21', s.on.machineId, SHARED, null, [0, 0, 0, 0], 1),
    row('2026-12-22', laptop.machineId, elsewhere, 'haiku', [7, 0, 0, 3]),
  ])
  assert.deepEqual((await s.week('from=2026-12-22&days=1&zone=UTC')).body.rows.map(({ day }) => day), ['2026-12-22'])
  assert.deepEqual((await s.week('from=2026-12-28&zone=UTC')).body.rows, [])
})

test('jobs from before the first count are no part of a week, also on its day', async () => {
  const s = await desk({ start: new Date('2026-12-21T10:00:00Z') })
  const seen = async () => (await s.week('from=2026-12-21&zone=UTC')).body
  await s.job('old', DONE)
  assert.deepEqual(await seen(), { from: '2026-12-21', first: null, rows: [] })
  s.platform.clock.advance(60_000)
  const { id } = await s.job('talk', { ...DONE, tokens: total({ haiku: [10, 0, 100, 5] }) })
  s.platform.clock.advance(60_000)
  await s.job('mute', DONE)
  const { first, rows } = await seen()
  assert.equal(first, (await s.run(id)).endedAt)
  assert.deepEqual(rows.map(({ model, notCounted }) => [model, notCounted]), [['haiku', 0], [null, 1]])
})

test('a build with an account of another computer counts for that account, on the computer that built', async () => {
  const s = await desk()
  const lender = await s.computer('Lender', [account('claude', OTHER)])
  await s.poll(lender, undefined, [], undefined, { proxy: { address: '100.64.0.9:47810', name: null } })
  const { id: lent, source } = await s.keyOf(lender, 'claude')
  const { tokens } = await s.job('build', { type: 'failed', error: 'No.', tokens: total({ haiku: [3, 0, 0, 1] }) }, {
    prompt: 'Build it.', machineId: s.on.machineId, pick: { source, machine: s.on.machineId },
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: lent, proxy: null },
  })
  assert.deepEqual(tokens, shown('haiku', [3, 0, 0, 1]))
  const { body } = await s.week(`from=${s.platform.clock.now().toISOString().slice(0, 10)}&zone=UTC`)
  assert.deepEqual(body.rows.map(({ machine, kind, source: used, fresh }) => [machine, kind, used, fresh]), [[s.on.machineId, 'build', source, 3]])
})

test('a test by an agent counts in the week like a build, and a delivery does not', async () => {
  const s = await desk()
  const { id: signIn, source } = await s.keyOf(s.on, 'claude')
  const start = { prompt: 'Choose.', machineId: s.on.machineId, pick: { source, machine: s.on.machineId } }
  const commit = 'b'.repeat(40)
  const { id } = await s.job('test', { type: 'failed', error: 'No.', tokens: total({ haiku: [3, 0, 0, 1] }) }, { ...start, work: { action: 'test', order: 'wor_1', key: 'WO-1', attempt: 1, testRun: 'run_1', repository: REPO, commit, cases: ['case_1'], account: signIn, proxy: null } })
  const week = async () => (await s.week(`from=${s.platform.clock.now().toISOString().slice(0, 10)}&zone=UTC`)).body.rows.map(({ kind, fresh }) => [kind, fresh])
  assert.deepEqual(await week(), [['test', 3]])
  await s.platform.db.query(`update runs_runs set work = '{"action":"deliver"}' where id = $1`, [id])
  assert.deepEqual(await week(), [])
})

test('a day is the person’s own day, also when the clock changes in it', async () => {
  const s = await desk({ start: new Date('2026-10-24T21:59:00Z') })
  const tokens = total({ haiku: [1, 0, 0, 1] })
  const at = async (iso: string) => {
    s.platform.clock.advance(new Date(iso).getTime() - s.platform.clock.now().getTime())
    await s.job(`ses-${iso}`, { ...DONE, tokens })
  }
  await at('2026-10-24T21:59:30Z')
  await at('2026-10-24T22:30:00Z')
  await at('2026-10-25T22:30:00Z')
  await at('2026-10-25T23:30:00Z')
  const days = async (query: string) => (await s.week(query)).body.rows.map(({ day, fresh }) => [day, fresh])
  assert.deepEqual(await days('from=2026-10-24&days=3&zone=Europe/Berlin'), [['2026-10-24', 1], ['2026-10-25', 2], ['2026-10-26', 1]])
  assert.deepEqual(await days('from=2026-10-25&days=1&zone=Europe/Berlin'), [['2026-10-25', 2]])
})

test('a week needs a real day, a real time zone and at most 31 days, and shows only the person’s own jobs', async () => {
  const s = await desk()
  await s.job('talk', { ...DONE, tokens: total({ haiku: [10, 0, 100, 5] }) })
  const day = s.platform.clock.now().toISOString().slice(0, 10)
  for (const query of ['zone=UTC', 'from=2026-02-30&zone=UTC', 'from=today&zone=UTC', `from=${day}`, `from=${day}&zone=Mars/Base`, `from=${day}&zone=%2B07:00`, `from=${day}&zone=UTC'`, 'from=0000-01-01&zone=UTC', 'from=1999-12-31&zone=UTC', `from=${day}&zone=UTC&days=32`, `from=${day}&zone=UTC&days=0`, `from=${day}&zone=UTC&days=`, `from=${day}&zone=UTC&days=%207`, `from=${day}&zone=UTC&days=0x7`]) assert.equal((await s.week(query)).status, 400, query)
  assert.equal((await s.week(`from=${day}&zone=Asia/Ho_Chi_Minh&days=31`)).status, 200)
  assert.equal((await s.request('GET', `/api/runs/tokens?from=${day}&zone=UTC`)).status, 401)
  const other = await testSignIn(s.app, s.platform)
  const res = await s.request('GET', `/api/runs/tokens?from=${day}&zone=UTC`, { headers: other.headers })
  assert.deepEqual(await res.json(), { from: day, first: null, rows: [] })
})
