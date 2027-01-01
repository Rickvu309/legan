import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QueuedCause, WorkSpec } from '../../../../shared/index.ts'
import type { AccountId, RunId } from '../../platform/index.ts'
import { LIMITED, type BuildHold } from './holds.ts'
import { LOCK_ORDER } from './testing/locks.ts'
import { AGENTS, account, bench, MARK, REPO, RUNNER, type Paired } from './testing/router.ts'

const SAID = 'Waiting for your plan. It resets at 14:00 UTC.'
const OFFLINE_MS = 61_000
const LIMIT_MS = 2000
const SLACK_MS = 2500
const REST_MS = 10_000

type Asked = Parameters<BuildHold>[2]

const holding = async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const { id: source } = await s.keyOf(laptop, 'claude')
  let n = 0
  const build = (more: object = {}) => {
    const at = ++n
    s.platform.clock.advance(1)
    return s.start({ sessionId: `wo-${at}`, machineId: laptop.machineId, prompt: 'Build it.', work: { action: 'build', order: `wor_${at}`, key: `WO-${at}`, attempt: 1, title: 'Add it', repository: REPO, from: null, account: source, proxy: null, ...more } as WorkSpec })
  }
  const held = new Set<string>()
  const asked: Asked[] = []
  const ask = (question: BuildHold, ...others: AccountId[]) => s.runs.buildHold(question, new Set([s.person.accountId, ...others]))
  const hold = () => ask(async (_tx, _accountId, builds) => {
    asked.push(builds)
    return new Map(builds.waiting.filter(({ run }) => held.has(run)).map(({ run }) => [run, SAID]))
  })
  const taken = async (running: string[] = [], on: Paired = laptop) => (await s.poll(on, undefined, running)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const ids = async (running: string[] = []) => (await taken(running)).map(run => run.id)
  const said = async (id: RunId) => {
    const { state, queuedCause, queuedReason } = await s.run(id)
    return [state, queuedCause, queuedReason]
  }
  const statements = async (work: () => Promise<unknown>): Promise<string[]> => {
    const seen: string[] = []
    const { db } = s.platform
    const { tx, query } = db
    db.query = (sql, params) => (seen.push(sql), query.call(db, sql, params)) as never
    db.tx = fn => tx.call(db, inner => fn({ ...inner, query: (sql, params) => (seen.push(sql), inner.query(sql, params)) })) as never
    try {
      await work()
    } finally {
      Object.assign(db, { tx, query })
    }
    return seen
  }
  return { ...s, laptop, source, build, held, asked, ask, hold, taken, ids, said, statements }
}

const workspaceBeside = async (s: Awaited<ReturnType<typeof holding>>) => {
  const other = await s.beside()
  const desk = await other.computer('Desk')
  const { id: source } = await other.keyOf(desk, 'claude')
  const { id } = await other.start({ sessionId: 'wo-1', machineId: desk.machineId, prompt: 'Build it.', work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account: source, proxy: null } as WorkSpec })
  const ids = async () => (await other.poll(desk)).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
  return { other, id, ids }
}

test('without a question every build is taken as before, with not one query more', async () => {
  const polls = []
  for (const asks of [false, true]) {
    const s = await holding()
    if (asks) s.hold()
    const builds = [await s.build(), await s.build(), await s.build()].map(run => run.id)
    let given: string[] = []
    const seen = await s.statements(async () => { given = await s.ids() })
    assert.deepEqual(given, builds.slice(0, 2))
    const swept = await s.statements(s.settled)
    polls.push({ seen, own: [...seen, ...swept].filter(sql => sql === LIMITED || /transaction read only|statement_timeout|claimed_at is null and work/.test(sql)).length })
  }
  const [without, asking] = polls
  assert.equal(without?.own, 0)
  assert.ok(asking && asking.own > 0, 'the look finds the queries of a question')
  assert.equal(asking.seen.length - without.seen.length, 4)
})

test('a workspace nobody asks about has its builds taken with not one query more, also while the question of another one fails', async () => {
  const seen = []
  for (const asks of [false, true]) {
    const s = await holding()
    const beside = await workspaceBeside(s)
    if (asks) {
      s.ask(async () => { throw new Error('No answer.') })
      await s.build()
      assert.deepEqual(await s.ids(), [])
    }
    const sent = await s.statements(async () => { assert.deepEqual(await beside.ids(), [beside.id]) })
    assert.equal((await beside.other.run(beside.id)).queuedReason, null)
    seen.push(sent)
  }
  assert.deepEqual(seen[1], seen[0])
})

test('a held build stays queued with its reason, takes no place, and nobody waits behind it', async () => {
  const s = await holding()
  s.hold()
  const [a, b, c, d] = [await s.build(), await s.build(), await s.build(), await s.start()]
  s.held.add(a.id)
  assert.deepEqual(await s.ids(), [b.id, c.id])
  await s.settled()
  assert.deepEqual(await s.said(a.id), ['queued', 'plan_limit', SAID])
  assert.deepEqual(await s.said(d.id), ['queued', 'computer_full', 'Waiting for “Laptop”. This is next.'])
  const next = await s.start()
  assert.equal(next.queuedReason, 'Waiting for “Laptop”. 1 job is ahead.')
  s.held.clear()
  await s.settled()
  assert.deepEqual(await s.said(a.id), ['queued', 'computer_full', 'Waiting for “Laptop”. This is next.'])
})

test('a held build can be stopped, and does not come back when the hold ends', async () => {
  const s = await holding()
  s.hold()
  const { id } = await s.build()
  s.held.add(id)
  assert.deepEqual(await s.ids(), [])
  await s.runs.stop(s.person.accountId, id)
  assert.deepEqual(await s.said(id), ['stopped', null, null])
  s.held.clear()
  await s.settled()
  assert.deepEqual([await s.ids(), (await s.run(id)).state], [[], 'stopped'])
})

test('only builds are asked about, with the builds that stopped at the limit in the last ten minutes', async () => {
  const s = await holding()
  const resetsAt = '2030-01-01T05:00:00.000Z'
  const [limited, broken] = [await s.build(), await s.build()]
  const given = await s.taken()
  const lease = (id: string) => given.find(run => run.id === id)?.leaseToken ?? ''
  await s.finish(s.laptop, limited.id, lease(limited.id), { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt } })
  await s.finish(s.laptop, broken.id, lease(broken.id), { type: 'failed', error: 'It broke.' })
  const endedAt = s.platform.clock.now()
  s.hold()
  await s.ids()
  assert.deepEqual(s.asked, [], 'nothing is asked while no build waits')
  await s.start()
  await s.start({ sessionId: 'checks', machineId: s.laptop.machineId, work: { action: 'checks', order: null, key: null, attempt: null, repository: REPO, commit: null, install: true, online: true } as WorkSpec })
  const waits = await s.build({ attempt: 3 })
  s.held.add(waits.id)
  await s.ids()
  const waiting = [{ run: waits.id, order: 'wor_3', attempt: 3, account: s.source, model: null }]
  assert.deepEqual(s.asked.at(-1), { waiting, limited: [{ run: limited.id, order: 'wor_1', attempt: 1, account: s.source, model: null, endedAt, resetsAt, window: 'five_hour' }] })
  s.platform.clock.advance(10 * 60_000)
  await s.ids()
  assert.deepEqual(s.asked.at(-1), { waiting, limited: [] })
})

test('a build that was given out once is never held, also when it is given out again', async () => {
  const s = await holding()
  const { id } = await s.build()
  assert.deepEqual(await s.ids(), [id])
  s.hold()
  s.held.add(id)
  s.platform.clock.advance(5_000)
  assert.deepEqual(await s.ids(), [id])
  s.platform.clock.advance(OFFLINE_MS)
  await s.runs.sweep()
  assert.equal((await s.run(id)).state, 'queued')
  assert.deepEqual(await s.ids(), [id])
  assert.deepEqual(s.asked, [])
})

for (const [kind, fails] of [
  ['throws', async () => { throw new Error('No answer.') }],
  ['asks for something the database refuses', q => q.query('select nothing_like_this from runs_runs') as never],
  ['takes too long', q => q.query('select pg_sleep(20)') as never],
  ['never answers', () => new Promise<never>(() => {})],
  ['takes a little too long four times', async q => {
    for (let i = 0; i < 4; i++) await q.query('select pg_sleep(1.5)')
    return new Map()
  }],
  ['fails while its query still runs', async q => {
    void q.query('select pg_sleep(20)')
    void q.query('select pg_sleep(20)')
    throw new Error('No answer.')
  }],
] as const satisfies readonly (readonly [string, BuildHold])[]) test(`a question that ${kind} keeps only the builds waiting, and leaves their sentence as it was`, async () => {
  const s = await holding()
  s.hold()
  const [held, build, other] = [await s.build(), await s.build(), await s.start()]
  s.held.add(held.id)
  await s.settled()
  s.ask(fails)
  const began = performance.now()
  assert.deepEqual(await s.ids(), [other.id])
  const took = performance.now() - began
  assert.ok(took < LIMIT_MS + SLACK_MS, `the request for work took ${took} ms`)
  const failures = () => s.platform.logs.filter(line => line['event'] === 'runs.build_hold_failed').length
  assert.equal(failures(), 1)
  await s.settled()
  assert.equal(failures(), 1)
  assert.deepEqual([await s.said(held.id), await s.said(build.id)], [['queued', 'plan_limit', SAID], ['queued', null, null]])
  s.platform.clock.advance(60_000)
  await s.ids([other.id])
  assert.equal(failures(), 2, 'one line a minute')
  s.hold()
  s.platform.clock.advance(REST_MS)
  assert.deepEqual(await s.ids([other.id]), [build.id])
})

test('after a question that failed, the next one of that workspace comes ten seconds later', async () => {
  const s = await holding()
  const beside = await workspaceBeside(s)
  const asked = { here: 0, beside: 0 }
  let isBroken = true
  s.ask(async (_q, accountId) => {
    asked[accountId === s.person.accountId ? 'here' : 'beside']++
    if (isBroken && accountId === s.person.accountId) throw new Error('No answer.')
    return new Map()
  }, beside.other.person.accountId)
  const [first, build] = [await s.start(), await s.build()]
  asked.here = 0
  s.platform.clock.advance(REST_MS)
  const [given] = await s.taken()
  assert.equal(given?.id, first.id)
  assert.equal(asked.here, 1)
  await s.finish(s.laptop, given.id, given.leaseToken)
  const second = await s.start()
  isBroken = false
  s.platform.clock.advance(REST_MS - 5000 - 1)
  const seen = await s.statements(async () => { assert.deepEqual(await s.ids(), [second.id]) })
  await s.settled()
  assert.equal(asked.here, 1)
  assert.equal(seen.filter(sql => sql === LIMITED || /transaction read only|statement_timeout/.test(sql)).length, 0)
  assert.deepEqual(await beside.ids(), [beside.id])
  assert.ok(asked.beside > 0)
  s.platform.clock.advance(1)
  assert.deepEqual(await s.ids([second.id]), [build.id])
  assert.equal(asked.here, 2)
})

test('a computer that waits for work gets a build soon after the question answers again', async () => {
  const s = await holding()
  s.ask(async () => { throw new Error('No answer.') })
  const { id } = await s.build()
  const { commands } = await s.heldPoll(20_000, s.laptop.token, [], AGENTS, { ...RUNNER, accounts: [account('claude', MARK), account('codex', null)] })
  s.hold()
  s.platform.clock.advance(REST_MS)
  assert.deepEqual((await commands).flatMap(command => (command.type === 'run' ? [command.run.id] : [])), [id])
})

test('a request asks once, before it takes anything, also when it looks again for a conversation of its own', async () => {
  const s = await holding()
  const alone = new Set<string>()
  s.runs.material(async (_tx, run) => (alone.has(run.requestId) ? 'alone' : null))
  const older = await s.start({ sessionId: 'ses-old', requestId: 'older' })
  const [spec] = await s.taken()
  assert.equal(spec?.id, older.id)
  assert.equal((await s.report(s.laptop.token, older.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: '0b9f5a52-7c55-4f0e-9d0e-2f8a4f1f6a11' }, { seq: 2, type: 'text', text: 'I begin.' }, { seq: 3, type: 'failed', error: 'Out of credit' }])).status, 200)
  const held = await s.build()
  const anew = await s.start({ sessionId: 'ses-old', requestId: 'letter' })
  alone.add('letter')
  const stop = s.platform.recordLocks(LOCK_ORDER)
  const { db } = s.platform
  const { tx } = db
  let open = 0
  db.tx = async fn => {
    open++
    try {
      return await tx.call(db, fn) as never
    } finally {
      open--
    }
  }
  const openThen: number[] = []
  s.ask(async () => {
    openThen.push(open)
    return new Map([[held.id, SAID]])
  })
  const given = await s.ids()
  const all = stop()
  assert.deepEqual([given, openThen], [[anew.id], [1]], 'only the transaction of the question is open while it is asked')
  assert.ok(all.filter(({ kinds }) => kinds.includes('computers')).length > 1, 'the request looked again')
  for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
})

test('a build that is queued after the question waits for the next look', async () => {
  const s = await holding()
  const late: RunId[] = []
  s.ask(async () => {
    if (!late.length) late.push((await s.build()).id)
    return new Map()
  })
  const { id } = await s.build()
  assert.deepEqual(await s.ids(), [id])
  assert.deepEqual(await s.ids([id]), late)
})

test('to queue a job asks nothing, and a held build is not ahead of it', async () => {
  const s = await holding()
  s.hold()
  const [a, b] = [await s.build(), await s.build()]
  for (const { id } of [a, b]) s.held.add(id)
  await s.settled()
  const before = s.asked.length
  const next = await s.start()
  assert.equal(s.asked.length, before)
  assert.deepEqual(await s.said(next.id), ['queued', null, null])
})

test('a job queued behind builds that are held, but not yet said so, stops waiting for them at the next sweep', async () => {
  const s = await holding()
  s.hold()
  for (const { id } of [await s.build(), await s.build()]) s.held.add(id)
  const next = await s.start()
  assert.equal((await s.said(next.id))[1], 'computer_full')
  await s.settled()
  assert.deepEqual(await s.said(next.id), ['queued', null, null])
})

test('the transaction of a question ends only after its last query has ended', async () => {
  const s = await holding()
  await s.build()
  const { db } = s.platform
  const { tx } = db
  const leftRunning: number[] = []
  db.tx = fn => tx.call(db, async inner => {
    let running = 0
    const query = (sql: string, params?: readonly unknown[]) => {
      running++
      return inner.query(sql, params).finally(() => { running-- })
    }
    try {
      return await fn({ ...inner, query } as typeof inner)
    } finally {
      leftRunning.push(running)
    }
  }) as never
  let hasAsked = false
  s.ask(async q => {
    void q.query('select pg_sleep(20)').catch(() => {})
    await new Promise(done => setTimeout(done, 200))
    hasAsked = true
    throw new Error('No answer.')
  })
  await s.ids()
  assert.ok(hasAsked)
  assert.ok(leftRunning.every(count => count === 0), leftRunning.join(' '))
})

test('a build that was stopped before a computer took it is not asked about', async () => {
  const s = await holding()
  s.hold()
  const [stopped, waits] = [await s.build(), await s.build()]
  await s.runs.stop(s.person.accountId, stopped.id)
  s.held.add(waits.id)
  assert.deepEqual(await s.ids(), [])
  assert.deepEqual(s.asked.at(-1)?.waiting.map(({ run }) => run), [waits.id])
})

test('the sweep goes on with the other workspaces when the waiting builds of one can not be read', async () => {
  const s = await holding()
  const beside = [await workspaceBeside(s), await workspaceBeside(s)]
  await s.build()
  s.ask(async (_q, _accountId, builds) => new Map(builds.waiting.map(({ run }) => [run, SAID])), ...beside.map(({ other }) => other.person.accountId))
  const { db } = s.platform
  const { query } = db
  let failed = 0
  db.query = ((sql, params) => {
    if (!sql.includes('claimed_at is null and work') || params?.[0] !== s.person.accountId) return query.call(db, sql, params)
    failed++
    return Promise.reject(new Error('No answer.'))
  }) as typeof db.query
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  db.query = query
  assert.ok(failed > 0)
  for (const { other, id } of beside) assert.equal((await other.run(id)).queuedReason, SAID)
})

test('a question that is over can not use the transaction of the request any more', async () => {
  const s = await holding()
  const kept: Parameters<BuildHold>[0][] = []
  s.ask(async q => {
    kept.push(q)
    return new Map()
  })
  const { id } = await s.build()
  const seen = await s.statements(async () => {
    assert.deepEqual(await s.ids(), [id])
    await assert.rejects(kept.at(-1)!.query('select 42 as after_the_end'), /The question is over/)
  })
  assert.equal(seen.filter(sql => sql.includes('after_the_end')).length, 0)
})

const NO_ANSWER: readonly [string, BuildHold][] = [
  ['never answers', () => new Promise<never>(() => {})],
  ['fails', async () => { throw new Error('No answer.') }],
]

for (const [kind, fails] of NO_ANSWER) test(`the sweep goes on with the other workspaces when the question of one ${kind}`, async () => {
  const s = await holding()
  const beside = [await workspaceBeside(s), await workspaceBeside(s)]
  await s.build()
  s.ask(async (q, accountId, builds) => accountId === s.person.accountId ? fails(q, accountId, builds) : new Map(builds.waiting.map(({ run }) => [run, SAID])), ...beside.map(({ other }) => other.person.accountId))
  const began = performance.now()
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.ok(performance.now() - began < LIMIT_MS + SLACK_MS)
  for (const { other, id } of beside) assert.equal((await other.run(id)).queuedReason, SAID)
})

test('a computer that waits for work gets a held build soon after the hold ends', async () => {
  const s = await holding()
  s.hold()
  const { id } = await s.build()
  s.held.add(id)
  await s.settled()
  const { commands } = await s.heldPoll(20_000, s.laptop.token, [], AGENTS, { ...RUNNER, accounts: [account('claude', MARK), account('codex', null)] })
  s.held.clear()
  await s.settled()
  assert.deepEqual((await commands).flatMap(command => (command.type === 'run' ? [command.run.id] : [])), [id])
})

test('the builds that stopped at the limit are read through the index of the account and the time', async t => {
  const s = await holding()
  const { id } = await s.build()
  const { db, clock } = s.platform
  const { rows: columns } = await db.query<{ name: string }>(`select column_name as name from information_schema.columns where table_name = 'runs_runs' and column_name not in ('id', 'n', 'request_id', 'session_id', 'state', 'reason', 'ended_at')`)
  const rest = columns.map(column => column.name).join(', ')
  await db.query(
    `insert into runs_runs (id, request_id, session_id, state, reason, ended_at, ${rest}) select 'run_plan_' || i, null, 'ses-' || i, 'failed', 'plan_limit', $2::timestamptz - i * interval '1 minute', ${rest}
     from runs_runs, generate_series(1, 12000) i where id = $1`,
    [id, clock.now()],
  )
  await db.query('analyze runs_runs')
  const { rows } = await db.query<{ 'QUERY PLAN': string }>(`explain (analyze, buffers) ${LIMITED}`, [s.person.accountId, new Date(clock.now().getTime() - 10 * 60_000)])
  const plan = rows.map(row => row['QUERY PLAN']).join('\n')
  t.diagnostic(plan)
  assert.match(plan, /runs_runs_ended/)
  assert.match(plan, /Index Cond: \(\(account_id = .*ended_at > /)
  assert.doesNotMatch(plan, /Seq Scan/)
})

const CAUSES = {
  no_computer: true, all_offline: true, agent_not_ready: true, chosen_removed: true, chosen_offline: true, chosen_not_ready: true, still_held: true, all_paused: true, chosen_paused: true,
  sign_in: true, source_gone: true, hub_off: true, hub_limit: true, computer_full: true, plan_limit: true,
} satisfies Record<QueuedCause, true>

test('the table takes every cause a queued job can wait for', async () => {
  const s = await holding()
  const { id } = await s.build()
  const put = (cause: string) => s.platform.db.query('update runs_runs set queued_cause = $2 where id = $1', [id, cause])
  for (const cause of Object.keys(CAUSES)) await put(cause)
  await assert.rejects(put('another'), /runs_runs_queued_cause_check/)
})
