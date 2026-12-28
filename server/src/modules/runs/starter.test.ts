import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { AccountId, HttpError, Tx } from '../../platform/index.ts'
import { setPollHold } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { AGENTS, MARK, OTHER, REPO, SHARED, account, bench, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

type Bench = Awaited<ReturnType<typeof bench>>

const notYours = (error: HttpError) => error.status === 403 && error.code === 'not_your_source'
const theirsIn = (s: Bench, owner = newAccount(), accounts?: unknown[]) => s.computer('Theirs', accounts, undefined, owner)
const startedBy = (s: Bench, id: string, by: AccountId | null) => s.platform.db.query('update runs_runs set started_by = $2 where id = $1', [id, by])
const ended = async (s: Bench, id: Parameters<Bench['run']>[0]) => {
  const { state, reason, machineId } = await s.run(id)
  return [state, reason, machineId]
}
const NOT_YOURS = ['failed', 'not_your_source', null]
const delivery = { action: 'deliver', order: 'wor_1', key: 'WO-1', attempt: 1, repository: REPO, branch: 'legan/wo-1', base: 'a'.repeat(40), head: 'b'.repeat(40), title: 'Add it', body: '', pullRequest: null } as WorkSpec

test('a run stores who started it', async () => {
  const s = await bench()
  await s.computer('Laptop')
  const colleague = newAccount()
  await theirsIn(s, colleague)
  const [own, theirs] = [await s.start(), await s.start({ startedBy: colleague })]
  const { rows } = await s.platform.db.query('select id, account_id, started_by, started_from from runs_runs order by n')
  assert.deepEqual(rows, [own, theirs].map((run, i) => ({ id: run.id, account_id: s.person.accountId, started_by: i ? colleague : s.person.accountId, started_from: null })))
})

for (const router of [true, false]) {
  const named = router ? 'the rule on' : 'ROUTER=off'
  test(`${named}: work that names somebody else’s computer is refused when it is sent`, async () => {
    const s = await bench({ router })
    const [mine, theirs] = [await s.computer('Mine'), await theirsIn(s, undefined, [account('claude', OTHER)])]
    const at = (on: Paired): Partial<StartInput> => (router ? { pick: { source: on === mine ? SHARED : `claude/mark/${OTHER}`, machine: on.machineId } } : { agent: 'claude', machineId: on.machineId })
    await assert.rejects(s.start(at(theirs)), notYours)
    const run = await s.start(at(mine))
    assert.deepEqual((await s.claim(mine)).map(r => r.id), [run.id])
  })

  test(`${named}: a choice that names only a program stays on the person’s own computers`, async () => {
    const s = await bench({ router })
    const theirs = await theirsIn(s, undefined, [account('claude', OTHER)])
    const mine = await s.computer('Mine')
    const run = await s.start({ agent: 'claude', pick: { agent: 'claude' } })
    assert.deepEqual(await s.claim(theirs), [])
    assert.deepEqual((await s.claim(mine)).map(r => r.id), [run.id])
    await assert.rejects(s.start(router ? { pick: { agent: 'claude', machine: theirs.machineId } } : { agent: 'claude', pick: { agent: 'claude' }, machineId: theirs.machineId }), notYours)
  })

  test(`${named}: work is refused when no computer belongs to the person who sends it, and waits when there is no computer at all`, async () => {
    const s = await bench({ router })
    const run = await s.start()
    assert.equal(run.queuedCause, 'no_computer')
    await theirsIn(s)
    await assert.rejects(s.start(), notYours)
  })

  test(`${named}: a computer never gets a run somebody else started, and the run ends when its starter has no computer`, async () => {
    const s = await bench({ router })
    const theirs = await s.computer('Theirs')
    const run = await s.start()
    await startedBy(s, run.id, newAccount())
    assert.deepEqual(await s.claim(theirs), [])
    assert.deepEqual(await ended(s, run.id), NOT_YOURS)
  })

  test(`${named}: a run waits for its starter’s own computer while that one is offline, paused, signed out or full`, async t => {
    const cases: Record<string, { stop: (s: Bench, on: Paired) => Promise<unknown>; back: (s: Bench, on: Paired) => Promise<unknown> }> = {
      offline: { stop: async s => s.platform.clock.advance(10 * 60_000), back: async () => {} },
      paused: { stop: async (s, on) => pause(s, on, true), back: async (s, on) => pause(s, on, false) },
      'signed out': { stop: (s, on) => s.poll(on, [], [], [{ ...AGENTS[0], problem: 'signed_out' }]), back: (s, on) => s.poll(on, [account('claude', MARK)], [], [{ ...AGENTS[0], problem: 'signed_out' }]) },
      ...(router && { full: { stop: async (s, on) => { for (let i = 0; i < 2; i++) await s.start(); assert.equal((await s.claim(on)).length, 2) }, back: async (s, on) => { await s.request('PUT', `/api/machines/${on.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 4 } }) } } }),
    }
    for (const [name, { stop, back }] of Object.entries(cases)) {
      await t.test(name, async () => {
        const s = await bench({ router })
        const [mine, theirs] = [await s.computer('Mine'), await theirsIn(s)]
        await stop(s, mine)
        const run = await s.start()
        assert.deepEqual(await s.claim(theirs), [])
        await s.settled()
        assert.deepEqual(await s.claim(theirs), [])
        assert.equal((await s.run(run.id)).state, 'queued')
        await back(s, mine)
        await s.settled()
        assert.ok((await s.poll(mine, [account('claude', MARK)])).some(c => c.type === 'run' && c.run.id === run.id))
      })
    }
  })

  test(`${named}: a delivery goes to the computer that built it when it belongs to the starter`, async () => {
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    const work = { sessionId: 'wo', machineId: desk.machineId, work: delivery }
    await assert.rejects(s.start({ ...work, startedBy: newAccount() }), { code: 'machine_revoked' })
    const run = await s.start({ ...work, startedBy: s.person.accountId })
    assert.deepEqual((await s.claim(desk)).map(r => r.id), [run.id])
  })

  test(`${named}: rows an earlier server wrote belong to the person of the workspace`, async () => {
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    const run = await s.start()
    await startedBy(s, run.id, null)
    assert.deepEqual((await s.claim(desk)).map(r => r.id), [run.id])
  })

  test(`${named}: a run whose computer turns out to be somebody else’s ends there, also when its starter has one`, async () => {
    const s = await bench({ router })
    const colleague = newAccount()
    const [desk, laptop] = [await s.computer('Desk'), await theirsIn(s, colleague)]
    const run = await s.start(router ? { pick: { source: SHARED, machine: desk.machineId } } : { agent: 'claude', machineId: desk.machineId })
    await startedBy(s, run.id, colleague)
    assert.deepEqual([await s.claim(laptop), await s.claim(desk)], [[], []])
    assert.deepEqual(await ended(s, run.id), NOT_YOURS)
  })
}

test('an account two people are both signed in to counts as the own one of each', async () => {
  const s = await bench()
  const colleague = newAccount()
  const [mine, theirs] = [await s.computer('Mine'), await theirsIn(s, colleague)]
  const [own, other] = [await s.start({ pick: { source: SHARED } }), await s.start({ pick: { source: SHARED }, startedBy: colleague })]
  assert.deepEqual([(await s.claim(mine)).map(r => r.id), (await s.claim(theirs)).map(r => r.id)], [[own.id], [other.id]])
})

test('a page that asks where work would run hears that it is not the person’s own', async () => {
  const s = await bench()
  await s.computer('Mine')
  await theirsIn(s, undefined, [account('claude', OTHER)])
  const { refused, chosen } = await s.runs.resolve(s.person.accountId, { kind: 'chat', pick: { source: `claude/mark/${OTHER}` } })
  assert.deepEqual([refused?.reason, chosen], ['not_your_source', null])
})

const pause = (s: Bench, on: Paired, paused: boolean) => s.request('PUT', `/api/machines/${on.machineId}/paused`, { headers: s.person.headers, body: { paused } })

const ELSEWHERE = { 'another provider': [account('codex', null)], 'another sign-in at the same provider': [account('claude', OTHER)] }

for (const [other, accounts] of Object.entries(ELSEWHERE)) {
  for (const router of [true, false]) {
    test(`with ${other} ready on a second computer${router ? '' : ' and ROUTER=off'}, no job goes there by itself: computer off, signed out, at a plan limit`, async () => {
      const s = await bench({ router })
      const [desk, laptop] = [await s.computer('Desk', [account('claude', MARK)]), await s.computer('Laptop', accounts)]
      const agents = AGENTS.filter(a => accounts.some(found => found.agent === a.id))
      const elsewhere = async () => (await s.poll(laptop, accounts, [], agents)).filter(c => c.type === 'run')
      const send = () => s.start(router ? { pick: { source: SHARED } } : { agent: 'claude', machineId: desk.machineId })

      const limited = await send()
      const [spec] = await s.claim(desk)
      await s.finish(desk, limited.id, spec!.leaseToken, { type: 'failed', error: 'You’ve reached your plan’s limit.', reason: 'plan_limit' })
      await s.settled()
      assert.deepEqual([(await s.run(limited.id)).state, await elsewhere()], ['failed', []])

      await s.poll(desk, [], [], [{ ...AGENTS[0], problem: 'signed_out' }])
      const signedOut = await send()
      await s.settled()
      assert.deepEqual([(await s.run(signedOut.id)).state, await elsewhere()], ['queued', []])

      s.platform.clock.advance(10 * 60_000)
      const off = await send()
      await elsewhere()
      await s.settled()
      assert.deepEqual([(await s.run(off.id)).state, await elsewhere()], ['queued', []])
      assert.equal((await s.platform.db.query('select 1 from runs_runs')).rows.length, 3)
    })
  }
}

for (const router of [true, false]) {
  test(`${router ? 'the rule on' : 'ROUTER=off'}: a run queued while a poll has just read that nothing waits starts in that same poll`, async () => {
    const s = await bench({ router })
    const desk = await s.computer('Desk')
    setPollHold(s.platform, 10_000)
    const { db } = s.platform
    const query = db.query.bind(db)
    const late: Array<ReturnType<Bench['start']>> = []
    db.query = (async (sql: string, params?: unknown[]) => {
      const found = await query(sql, params as never)
      if (sql.includes('bool_or') && !late.length) await late[late.push(s.start()) - 1]
      return found
    }) as typeof db.query
    const asked = performance.now()
    const taken = (await s.claim(desk)).map(run => run.id)
    assert.deepEqual(taken, [(await late[0])?.id])
    assert.ok(performance.now() - asked < 5000)
  })
}

test('a build that finds its repository only on somebody else’s computer never names that computer', async () => {
  const s = await bench()
  const mine = await s.computer('Mine')
  await theirsIn(s, undefined, [account('claude', OTHER)])
  await s.set({ machine: mine.machineId })
  await s.poll(mine, undefined, [], AGENTS, { repos: [] })
  const looked = async () => (await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO })).refused
  assert.deepEqual([(await looked())?.reason, (await looked())?.machine], ['cannot_start', mine.machineId])
  const second = await s.pair(s.person.accountId, 'Second')
  await s.poll(second, [], [], [])
  assert.equal((await looked())?.machine, second.machineId)
})

test('a hand-out reads build starters once for all jobs without a starter and never for jobs with one', async () => {
  for (const old of [false, true]) {
    const s = await bench()
    const desk = await s.computer('Desk')
    for (const n of [1, 2]) {
      const run = await s.start({ sessionId: 'wo-' + n, machineId: desk.machineId, work: { ...delivery, attempt: n } as WorkSpec, startedBy: s.person.accountId })
      if (old) await startedBy(s, run.id, null)
    }
    const { db } = s.platform
    const real = db.tx
    let reads = 0
    db.tx = (fn => real.call(db, tx => fn({ ...tx, query: ((...args: Parameters<Tx['query']>) => {
      if (args[0].includes('as build_starter')) reads++
      return tx.query(...args)
    }) as Tx['query'] }))) as typeof db.tx
    try {
      assert.equal((await s.claim(desk)).length, 2)
      assert.equal(reads, old ? 1 : 0)
    } finally {
      db.tx = real
    }
  }
})
