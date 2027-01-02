import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { AccountId, HttpError, Tx } from '../../platform/index.ts'
import { isOutboxClaim, outboxMessages } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { setPollHold } from '../machines/index.ts'
import { HUB_GUESTS_FROM } from '../machines/testing/install.ts'
import type { RunsHandle, StartInput } from './index.ts'
import { AGENTS, MARK, OTHER, REPO, SHARED, account, bench, joined, joinedFactory, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

type Bench = Awaited<ReturnType<typeof bench>>

type NeedsPerson<F, Args extends unknown[]> = F extends (...args: Args) => unknown ? false : true
type Id = Parameters<RunsHandle['answer']>[1]
const required: {
  start: NeedsPerson<RunsHandle['start'], [AccountId, { sessionId: string }]>
  answer: NeedsPerson<RunsHandle['answer'], [AccountId, Id, { text: string }]>
  rerun: NeedsPerson<RunsHandle['rerun'], [AccountId, Id, {}]>
  resolve: NeedsPerson<RunsHandle['resolve'], [AccountId, { kind: 'chat' }]>
} = { start: true, answer: true, rerun: true, resolve: true }

for (const alone of [true, false]) {
  test(`the named person resolves, starts, answers and retries work ${alone ? 'alone' : 'as a colleague'}`, async t => {
    const s = await bench({ router: true })
    const workspace = s.person.accountId
    const person = alone ? workspace : newAccount()
    const on = await s.computer('Desk', undefined, undefined, person)
    const { db } = s.platform
    const { tx, query } = db
    let count = 0
    const measure = (connection: Pick<Tx, 'query'>): Tx['query'] => (sql, params) => {
      if (!isOutboxClaim(sql)) count++
      return connection.query(sql, params)
    }
    db.query = measure({ query: query.bind(db) })
    db.tx = run => tx.call(db, inner => run({ ...inner, query: measure(inner) })) as ReturnType<typeof run>
    t.after(() => Object.assign(db, { tx, query }))
    const check = async <T>(name: keyof typeof required, action: () => Promise<T>) => {
      count = 0
      const result = await action()
      t.diagnostic(`${name} ${count} queries`)
      return result
    }
    const pick = { source: SHARED, machine: on.machineId }
    const preview = await check('resolve', () => s.runs.resolve(workspace, { kind: 'chat', pick }, { person }))
    assert.equal(preview.chosen?.machine, on.machineId)
    const start = await check('start', () => s.start({ startedBy: person, pick }))
    const ask = async (id: string) => {
      const [spec] = await s.claim(on)
      assert.equal(spec?.id, id)
      await s.finish(on, id, spec!.leaseToken, { type: 'question', text: 'Which floor?' })
    }
    await ask(start.id)
    const next = await check('answer', () => s.runs.answer(workspace, start.id, { startedBy: person, text: 'Third' }))
    await ask(next.id)
    const retry = await check('rerun', () => s.runs.rerun(workspace, next.id, { startedBy: person }))
    for (const run of [start, next, retry]) assert.ok(await s.runs.startedBy(workspace, run.id, person))
  })
}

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
    const person = await joinedFactory(s)
    const work = { sessionId: 'wo', projectId: 'portal', machineId: desk.machineId, work: delivery }
    await assert.rejects(s.start({ ...work, startedBy: person }), { code: 'machine_revoked' })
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
  const { refused, chosen } = await s.runs.resolve(s.person.accountId, { kind: 'chat', pick: { source: `claude/mark/${OTHER}` } }, { person: s.person.accountId })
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
  const looked = async () => (await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO }, { person: s.person.accountId })).refused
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

const onlyStarter = 'Not sent. Only the person who started this work can answer.'
const answer = { text: 'The third floor.' }
type Door = 'page' | 'build' | 'Factory chat'

async function question(router: boolean, door: Door, own = false) {
  const s = await bench({ router })
  const mine = await s.computer('Mine')
  const starter = own ? s.person.accountId : door === 'page' ? newAccount() : await joinedFactory(s)
  const on = own ? mine : await theirsIn(s, starter, [account('claude', OTHER)])
  const input: Partial<StartInput> = { startedBy: starter, agent: 'claude', ...(!own && door !== 'page' && { projectId: 'portal' }) }
  if (door === 'Factory chat') input.factory = { record: null }
  if (door === 'build') {
    const { id, source } = await s.keyOf(on, 'claude')
    input.machineId = on.machineId
    input.pick = { source, machine: on.machineId }
    input.prompt = 'Build it.'
    input.work = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null }
  }
  const first = await s.start(input)
  const [spec] = await s.claim(on)
  assert.equal(spec?.id, first.id)
  await s.finish(on, first.id, spec!.leaseToken, { type: 'question', text: 'Which floor?' })
  assert.equal((await s.run(first.id)).state, 'waiting_input')
  return { s, on, starter, first }
}

async function goesOn({ s, on, starter, first }: Awaited<ReturnType<typeof question>>, id: string) {
  const { rows } = await s.platform.db.query('select id, started_by, session_id from runs_runs order by n')
  assert.deepEqual(rows, [first.id, id].map(run => ({ id: run, started_by: starter, session_id: first.sessionId })))
  const [spec] = await s.claim(on)
  assert.equal(spec?.id, id)
  return spec!
}

for (const router of [true, false]) {
  const named = router ? 'the rule on' : 'ROUTER=off'
  for (const door of ['page', 'build', 'Factory chat'] as const) {
    test(`${named}: an answer goes on for the person who started the work (${door})`, async () => {
      const q = await question(router, door)
      const { s, first, starter } = q
      const next = await s.runs.answer(s.person.accountId, first.id, { ...answer, startedBy: starter })
      const spec = await goesOn(q, next.id)
      assert.match(spec.prompt, /The third floor/)
      if (door === 'page') assert.equal(spec.resumeSessionId, 'agent-session-1')
    })

    test(`${named}: the question waits for the person who started the work (${door})`, async () => {
      const { s, first } = await question(router, door)
      const sent = await s.post(`/api/runs/${first.id}/answer`, answer)
      assert.deepEqual([sent.status, sent.body.error?.message], door === 'page' ? [403, onlyStarter] : [404, 'Nothing is here.'])
      assert.deepEqual((await s.platform.db.query('select id, state from runs_runs')).rows, [{ id: first.id, state: 'waiting_input' }])
    })

    test(`${named}: one person answers on their own computer (${door})`, async () => {
      const q = await question(router, door, true)
      const sent = await q.s.post(`/api/runs/${q.first.id}/answer`, answer)
      assert.equal(sent.status, 200)
      await goesOn(q, sent.body.run.id)
    })
  }

  test(`${named}: a question belongs to its workspace`, async () => {
    const { s, first } = await question(router, 'page')
    const other = await s.beside()
    for (const action of ['answer', 'rerun']) {
      const sent = await other.post(`/api/runs/${first.id}/${action}`, action === 'answer' ? answer : {})
      assert.deepEqual([sent.status, sent.body.error?.message], [404, 'Nothing is here.'])
    }
  })

  test(`${named}: the person who started the work can try again`, async () => {
    const q = await question(router, 'page')
    const { s, first, starter } = q
    assert.equal(first.issueId, null)
    const next = await s.runs.rerun(s.person.accountId, first.id, { startedBy: starter })
    await goesOn(q, next.id)
  })

  test(`${named}: one person can try again from the page`, async () => {
    const q = await question(router, 'page', true)
    const sent = await q.s.post(`/api/runs/${q.first.id}/rerun`, {})
    assert.equal(sent.status, 200)
    await goesOn(q, sent.body.run.id)
  })

  test(`${named}: a follow-up and its next offer stay with the person who sent it`, async () => {
    const { s, first, on, starter } = await question(router, 'page')
    const next = await s.start({ sessionId: first.sessionId, startedBy: starter, message: 'Count the rooms.' })
    assert.equal((await s.claim(on))[0]?.id, next.id)
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    assert.equal((await s.run(next.id)).state, 'queued')
    assert.equal((await s.claim(on))[0]?.id, next.id)
    assert.deepEqual((await s.platform.db.query('select started_by from runs_runs where id = $1', [next.id])).rows, [{ started_by: starter }])
  })
}

for (const own of [false, true]) {
  test(own ? 'one person moves their waiting work' : 'only the person who started the work moves it', async () => {
    const s = await bench({ router: true })
    const starter = own ? s.person.accountId : newAccount()
    const desk = await theirsIn(s, starter)
    const laptop = await s.computer('Laptop', [account('claude', OTHER)], undefined, starter)
    const first = await s.start({ startedBy: starter, pick: { source: SHARED, machine: desk.machineId } })
    const sent = await s.post(`/api/runs/${first.id}/rerun`, { pick: { source: `claude/mark/${OTHER}`, machine: laptop.machineId }, ifWaiting: true })
    assert.equal(sent.status, own ? 200 : 403)
    if (!own) assert.deepEqual(sent.body.error, { code: 'starter_moves', message: 'Only the person who started this work can send it to another account.' })
    assert.equal((await s.run(first.id)).choice?.source, own ? `claude/mark/${OTHER}` : SHARED)
    assert.deepEqual((await s.claim(own ? laptop : desk)).map(run => run.id), [first.id])
  })
}

const issueId = 'ISS-1'
const noIssue = 'Only the person who started this work can try it again. You can send a new request instead.'
const failed = { type: 'failed', error: 'Try later.' }

test('only the workspace owner can start, answer and retry work through a hub', async () => {
  const open = new Set<string>()
  const s = await bench({ router: true, hub: { mode: 'list', accounts: open } })
  const { accountId } = s.person
  open.add(accountId)
  const created = await s.records.mutate<string>(accountId, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'all', op: 'put', data: { name: 'All', access: 'open', members: [] } },
    { mutationId: 'create', collection: 'issues', id: issueId, op: 'put', data: { title: 'Plans', team: 'all', project: null } },
  ])
  assert.deepEqual(created.map(result => result.status), ['applied', 'applied'])
  const member = await testSignIn(s.app, s.platform)
  assert.equal((await s.post('/api/auth/workspace', { name: 'Studio' })).status, 201)
  const members = membersFor(s.platform.db, accountId)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const setup = async (person: AccountId, name: string, mark: string) => {
    const on = await s.pair(accountId, name, undefined, person)
    const uses = { name, mark, state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
    const poll = async () => (await s.poll(on, [], [], AGENTS, { version: HUB_GUESTS_FROM, hub: { rev: null, state: null, uses } })).flatMap(c => c.type === 'run' ? [c.run] : [])
    await poll()
    return { on, poll, mark, input: { startedBy: person, pick: { machine: on.machineId, source: `claude/hub/${mark}` } } }
  }
  const starter = await setup(accountId, 'Desk', 'guest_anna')
  const presser = await setup(member.accountId, 'Laptop', 'guest_bo')
  const headers = { ...member.headers, 'x-legan-workspace': accountId }
  const resolve = await s.request('POST', '/api/runs/resolve', { headers, body: { kind: 'chat', pick: presser.input.pick } })
  assert.equal((await resolve.json() as { refused: { reason: string } }).refused.reason, 'source_unknown')
  const start = await s.request('POST', '/api/runs', { headers, body: { requestId: 'asked', sessionId: 'plan', message: 'Plan', pick: presser.input.pick } })
  assert.equal(start.status, 422)
  assert.deepEqual(await presser.poll(), [])
  const first = await s.start({ issueId, ...starter.input })
  const [asked] = await starter.poll()
  assert.equal(asked?.id, first.id)
  await s.finish(starter.on, first.id, asked!.leaseToken, { type: 'question', text: 'Which floor?' })
  const check = async (who: typeof starter, send: () => ReturnType<typeof s.start>) => {
    const { followed, hubs } = s.machines
    const { others } = hubs
    const people: AccountId[] = []
    const computers: string[][] = []
    s.machines.followed = (q, workspace, person, pick, known) => {
      people.push(person)
      return followed(q, workspace, person, pick, known)
    }
    hubs.others = async (q, workspace) => {
      const { state, uses } = await others(q, workspace)
      return {
        uses,
        state: {
          ...state,
          forComputers(ids) {
            computers.push([...ids])
            return state.forComputers(ids)
          },
        },
      }
    }
    try {
      const run = await send()
      assert.deepEqual([...new Set(people)], [who.input.startedBy])
      assert.ok(computers.length)
      for (const ids of computers) assert.deepEqual(ids, [who.on.machineId])
      assert.equal(run.choice?.source, who.input.pick.source)
      return run
    } finally {
      s.machines.followed = followed
      hubs.others = others
    }
  }
  const next = await check(starter, () => s.runs.answer(accountId, first.id, { ...answer, ...starter.input }))
  const [answered] = await starter.poll()
  assert.deepEqual([answered?.id, answered?.hub?.join], [next.id, starter.mark])
  await s.finish(starter.on, next.id, answered!.leaseToken, failed)
  const retry = await check(starter, () => s.runs.rerun(accountId, next.id, starter.input))
  assert.equal(retry.sessionId, first.sessionId)
  const moved = await s.runs.rerun(accountId, retry.id, { ...starter.input, ifWaiting: true })
  assert.equal(moved.id, retry.id)
  const [retried] = await starter.poll()
  assert.deepEqual([retried?.id, retried?.hub?.join], [retry.id, starter.mark])
  await s.finish(starter.on, retry.id, retried!.leaseToken, failed)
  await assert.rejects(s.runs.rerun(accountId, retry.id, presser.input), { code: 'source_unknown' })
  assert.deepEqual(await presser.poll(), [])
  const build = await s.start({
    ...starter.input, prompt: 'Build it.', machineId: starter.on.machineId,
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: starter.input.pick.source, proxy: null },
  })
  const [job] = await starter.poll()
  assert.equal(job?.id, build.id)
  await s.finish(starter.on, build.id, job!.leaseToken, { type: 'question', text: 'Which floor?' })
  const continued = await check(starter, () => s.runs.answer(accountId, build.id, { ...answer, startedBy: starter.input.startedBy }))
  const [result] = await starter.poll()
  assert.deepEqual([result?.id, result?.hub?.join], [continued.id, starter.mark])
})

async function atIssue(router: boolean, { isMember = false } = {}) {
  const s = await bench({ router })
  const { accountId } = s.person
  const starter = isMember ? await joined(s) : newAccount()
  const mine = await s.computer('Mine')
  const theirs = await theirsIn(s, starter, [account('claude', OTHER)])
  const created = await s.records.mutate<string>(accountId, 'browser', [
    { mutationId: 'team', collection: 'teams', id: 'all', op: 'put', data: { name: 'All', access: 'open', members: [] } },
    { mutationId: 'create', collection: 'issues', id: issueId, op: 'put', data: { title: 'Original plan', team: 'all', project: null } },
  ])
  assert.deepEqual(created.map(result => result.status), ['applied', 'applied'])
  const start = (more: Partial<StartInput> = {}) => s.start({ issueId, startedBy: starter, sessionId: 'planning', ...more })
  const take = async (id: string) => {
    const [spec] = await s.claim(theirs)
    assert.equal(spec?.id, id)
    return spec!
  }
  const end = async (id: string, last: object = failed) => s.finish(theirs, id, (await take(id)).leaseToken, last)
  const stored = async () => ({
    runs: (await s.platform.db.query('select id from runs_runs order by n')).rows,
    sessions: (await s.platform.db.query('select session_id from runs_sessions order by session_id')).rows,
    shown: (await s.records.list(accountId, 'agentSessions')).map(row => row.id).toSorted(),
  })
  const press = (id: string, body: object = {}) => s.post(`/api/runs/${id}/rerun`, body)
  const update = async (data: Record<string, unknown>) => {
    const [changed] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'update', collection: 'issues', id: issueId, op: 'patch', data }])
    assert.equal(changed?.status, 'applied')
  }
  const duringPress = async (id: string, change: () => Promise<void>) => {
    let messages: Awaited<ReturnType<typeof outboxMessages>> | undefined
    s.runs.promptRules(async () => {
      if (!messages) {
        await change()
        messages = await outboxMessages(s.platform)
      }
      return null
    })
    const sent = await press(id)
    assert.ok(messages)
    return { sent, messages }
  }
  return { s, accountId, starter, mine, theirs, start, take, end, stored, press, update, duringPress }
}

for (const router of [true, false]) {
  const named = router ? 'the rule on' : 'ROUTER=off'

  for (const [what, code] of [['the issue is closed', 'work_moved_on'], ['newer work has started', 'run_superseded'], ['the work is running', 'work_moved_on']] as const) {
    test(`${named}: “Try again” from a notice starts nothing for another person when ${what}`, async () => {
      const { s, accountId, start, end, take, update, stored } = await atIssue(router)
      const first = await start()
      if (what === 'the work is running') {
        await take(first.id)
        assert.equal((await s.run(first.id)).state, 'running')
      } else {
        await end(first.id)
        if (what === 'the issue is closed') await update({ status: 'done' })
        else await start({ sessionId: 'later' })
      }
      const before = await stored()
      const messages = await outboxMessages(s.platform)
      await assert.rejects(s.runs.rerun(accountId, first.id, { startedBy: accountId, requestId: 'tap:1', unlessMoved: true }), { status: 409, code })
      assert.deepEqual(await stored(), before)
      assert.deepEqual(await outboxMessages(s.platform), messages)
    })
  }

  test(`${named}: another person waits while the original work is running again`, async () => {
    const { s, theirs, start, take, stored, duringPress } = await atIssue(router)
    const first = await start()
    const spec = await take(first.id)
    const report = async () => assert.equal((await s.report(theirs.token, first.id, spec.leaseToken, [])).status, 200)
    await report()
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    assert.equal((await s.run(first.id)).state, 'lost')
    const before = await stored()
    const { sent, messages } = await duringPress(first.id, report)
    assert.equal((await s.run(first.id)).state, 'running')
    assert.deepEqual([sent.status, sent.body.error?.code], [409, 'session_busy'])
    assert.deepEqual(await stored(), before)
    assert.deepEqual(await outboxMessages(s.platform), messages)
  })

  test(`${named}: another person tries again from a shared issue`, async () => {
    const { s, start, end, update, stored, duringPress } = await atIssue(router)
    const first = await start()
    await end(first.id)
    const before = await stored()
    const { sent, messages } = await duringPress(first.id, () => update({ importedPrivate: true, project: null }))
    assert.deepEqual([sent.status, sent.body.error], [409, { code: 'issue_private', message: 'Share it with Legan first.' }])
    assert.deepEqual(await stored(), before)
    assert.deepEqual(await outboxMessages(s.platform), messages)
  })

  test(`${named}: another person starts one conversation with the latest issue title`, async () => {
    const { s, mine, start, end, update, stored, duringPress } = await atIssue(router)
    const first = await start()
    await end(first.id)
    const before = await stored()
    const { sent } = await duringPress(first.id, () => update({ title: 'Revised plan' }))
    assert.equal(sent.status, 200)
    const next = sent.body.run
    assert.notEqual(next.sessionId, first.sessionId)
    const after = await stored()
    assert.deepEqual(after.runs, [...before.runs, { id: next.id }])
    assert.deepEqual(after.sessions.map(row => row['session_id']), [first.sessionId, next.sessionId].toSorted())
    assert.deepEqual(after.shown, [first.sessionId, next.sessionId].toSorted())
    const [spec] = await s.claim(mine)
    assert.ok(spec)
    assert.equal(spec.id, next.id)
    assert.match(spec.prompt, /Revised plan/)
    assert.doesNotMatch(spec.prompt, /Original plan/)
  })

  test(`${named}: another person starts from the current issue in a conversation of their own`, async () => {
    const { s, accountId, mine, theirs, start, take, press } = await atIssue(router, { isMember: true })
    const doc = 'doc-orchard'
    const quotation = 'doc-river'
    const file = await s.files.put(accountId, { name: 'cedar.txt', body: new TextEncoder().encode('Cedar figures'), source: 'upload', uploader: accountId })
    const rows = await s.records.mutate<string>(accountId, 'browser', [
      { mutationId: 'orchard', collection: 'documents', id: doc, op: 'put', data: { title: 'Orchard figures', body: [], owner: accountId, visibility: 'Workspace' } },
      { mutationId: 'river', collection: 'documents', id: quotation, op: 'put', data: { title: 'River notes', body: [], owner: accountId, visibility: 'Workspace' } },
      { mutationId: 'timing', collection: 'issues', id: 'PLAN-7', op: 'put', data: { title: 'Timing', team: 'all', project: null } },
      { mutationId: 'figures', collection: 'activity', id: 'figures', op: 'put', data: { issue: 'PLAN-7', kind: 'comment', who: accountId, text: 'See this', at: s.platform.clock.now().toISOString(), replies: [], attach: [{ fileId: file.id, path: 'cedar.txt', name: 'cedar.txt' }] } },
    ])
    assert.deepEqual(rows.map(row => row.status), rows.map(() => 'applied'))
    const before = await start({ message: 'Plan the visit.' })
    const asked = await take(before.id)
    assert.equal((await s.report(theirs.token, before.id, asked.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'Which entrance?' }])).status, 200)
    const reply = await start({ message: 'The west gate.' })
    const answered = await take(reply.id)
    assert.equal((await s.report(theirs.token, reply.id, answered.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'West entrance recorded.' }])).status, 200)
    s.runs.checkTool(async () => {})
    s.runs.material(async (_tx, run) => run.requestId === 'channels:inb_1' ? { text: 'Agreed timing', given: ['PLAN-7'] } : null)
    const first = await start({
      requestId: 'channels:inb_1', message: '> **River notes**\n> North bank\n\nPrepare the itinerary.',
      sources: [doc], chosen: [doc], inputs: [{ fileId: file.id, path: 'inputs/cedar.txt' }],
      quote: [{ document: quotation, run: null }], tool: { id: 'client-memo' }, machineId: theirs.machineId,
      agent: 'claude', model: 'opus', ...(router && { pick: { source: `claude/mark/${OTHER}`, machine: theirs.machineId, model: 'opus' } }),
    })
    const spec = await take(first.id)
    assert.deepEqual(first.chosen, [doc])
    assert.ok(spec.inputs.some(input => input.fileId === file.id))
    const marks = ['Orchard figures', 'North bank', 'The west gate.', 'Agreed timing', 'Prepare the itinerary.']
    for (const mark of marks) assert.ok(spec.prompt.includes(mark), mark)
    const given = await s.runs.givenTo(accountId, first.id)
    for (const id of [doc, quotation, 'PLAN-7']) assert.ok(given.includes(id), id)
    await s.finish(theirs, first.id, spec.leaseToken, failed)
    const changed = await s.records.mutate<string>(accountId, 'browser', [
      { mutationId: 'project', collection: 'projects', id: 'p-new', op: 'put', data: { name: 'Autumn project', team: 'all', members: [] } },
      { mutationId: 'revise', collection: 'issues', id: issueId, op: 'patch', data: { title: 'Updated plan', project: 'p-new' } },
    ])
    assert.deepEqual(changed.map(row => row.status), ['applied', 'applied'])
    const sent = await press(first.id)
    assert.equal(sent.status, 200)
    const next = sent.body.run
    assert.notEqual(next.sessionId, first.sessionId)
    assert.deepEqual([next.issueId, next.projectId, next.message, next.documentId, next.factory, next.tool, next.requestedMachineId], [issueId, 'p-new', '', null, null, null, null])
    assert.notEqual(next.requestedModel, 'opus')
    assert.deepEqual([next.inputs, next.sources, next.chosen], [[], [], []])
    assert.deepEqual(await s.claim(theirs), [])
    const [fresh] = await s.claim(mine)
    assert.ok(fresh)
    assert.equal(fresh.id, next.id)
    assert.notEqual(fresh.folder, spec.folder)
    assert.equal(fresh.resumeSessionId, undefined)
    assert.match(fresh.prompt, /Updated plan/)
    assert.match(fresh.prompt, /Autumn project/)
    const [row] = (await s.platform.db.query('select started_by, prompt, fresh_prompt, inputs, sources, given, chosen, quote, repeats, resume_session_id, agreed, agreed_from from runs_runs where id = $1', [next.id])).rows
    assert.ok(row)
    assert.equal(row['started_by'], accountId)
    for (const key of ['quote', 'repeats', 'resume_session_id', 'agreed', 'agreed_from']) assert.equal(row[key], null, key)
    const kept = JSON.stringify([row, fresh, await s.runs.givenTo(accountId, next.id)])
    for (const mark of [...marks, 'Original plan', doc, quotation, 'cedar.txt', file.id, 'PLAN-7', 'client-memo', first.id, theirs.machineId]) assert.ok(!kept.includes(mark), mark)
  })

  for (const [name, message] of [['deleted issue', 'Its issue was deleted, so Legan can’t work on it.'], ['issue not shared with Legan', 'Share it with Legan first.'], ['no issue', noIssue]] as const) {
    test(`${named}: another person can try again only from an issue that exists and is shared (${name})`, async () => {
      const { s, accountId, start, end, press, stored } = await atIssue(router)
      const first = await start(name === 'no issue' ? { issueId: null } : {})
      await end(first.id)
      if (name !== 'no issue') {
        const [change] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'close', collection: 'issues', id: issueId, ...(name === 'deleted issue' ? { op: 'delete' as const } : { op: 'patch' as const, data: { importedPrivate: true, project: null } }) }])
        assert.equal(change?.status, 'applied')
      }
      const before = await stored()
      const sent = await press(first.id)
      assert.deepEqual(await stored(), before)
      if (name === 'no issue') assert.equal(sent.body.error?.code, 'issue_required')
      assert.equal(sent.body.error?.message, message)
    })
  }

  test(`${named}: the same press starts one conversation and one run`, async () => {
    const { start, end, press, stored } = await atIssue(router)
    const first = await start()
    await end(first.id)
    const again = () => press(first.id, { requestId: 'press-once' })
    const [a, b] = await Promise.all([again(), again()])
    assert.deepEqual([a.status, b.status], [200, 200])
    assert.equal(a.body.run.id, b.body.run.id)
    assert.notEqual(a.body.run.id, first.id)
    assert.notEqual(a.body.run.sessionId, first.sessionId)
    const after = await stored()
    assert.deepEqual([after.runs.length, after.sessions.length, after.shown.length], [2, 2, 2])
  })

  test(`${named}: the original question stays open when another person starts from the issue`, async () => {
    const { s, start, end, press, mine } = await atIssue(router)
    const first = await start()
    await end(first.id, { type: 'question', text: 'Which floor?' })
    const before = await s.run(first.id)
    assert.deepEqual([before.state, before.question], ['waiting_input', 'Which floor?'])
    const sent = await press(first.id)
    assert.equal(sent.status, 200)
    assert.notEqual(sent.body.run.sessionId, first.sessionId)
    assert.equal((await s.claim(mine))[0]?.id, sent.body.run.id)
    assert.deepEqual(await s.run(first.id), before)
    assert.deepEqual((await s.platform.db.query('select id from runs_runs where session_id = $1', [first.sessionId])).rows, [{ id: first.id }])
  })

  test(`${named}: work in the queue or running stays busy`, async () => {
    const { start, take, press, stored } = await atIssue(router)
    const first = await start()
    const before = await stored()
    for (const state of ['queued', 'running']) {
      if (state === 'running') await take(first.id)
      const sent = await press(first.id)
      assert.deepEqual([sent.status, sent.body.error?.code], [409, 'session_busy'])
      assert.deepEqual(await stored(), before)
    }
  })
}

test('ROUTER=off: waiting work stays where it is', async () => {
  const { start, press, stored } = await atIssue(false)
  const first = await start()
  const before = await stored()
  for (const ifWaiting of [true, false]) {
    const sent = await press(first.id, { pick: { source: SHARED }, ifWaiting })
    assert.deepEqual([sent.status, sent.body.error?.code], [409, 'accounts_not_chosen'])
    assert.deepEqual(await stored(), before)
  }
})

for (const router of [true, false]) {
  test(`${router ? 'the rule on' : 'ROUTER=off'}: a request belongs to the person who made it`, async () => {
    const { start, end, press, stored } = await atIssue(router)
    const first = await start({ requestId: 'one-request' })
    await end(first.id)
    const before = await stored()
    const sent = await press(first.id, { requestId: 'one-request' })
    assert.deepEqual([sent.status, sent.body.error?.code, sent.body.run], [404, 'not_found', undefined])
    assert.deepEqual(await stored(), before)
  })
}

for (const router of [true, false]) {
  test(`${router ? 'the rule on' : 'ROUTER=off'}: the same press still names its run after the issue is deleted`, async () => {
    const { s, accountId, start, end, press, stored } = await atIssue(router)
    const first = await start()
    await end(first.id)
    const again = () => press(first.id, { requestId: 'press-twice' })
    const sent = await again()
    assert.equal(sent.status, 200)
    assert.notEqual(sent.body.run.id, first.id)
    const [removed] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'remove', collection: 'issues', id: issueId, op: 'delete' }])
    assert.equal(removed?.status, 'applied')
    const before = await stored()
    const repeated = await again()
    assert.deepEqual(await stored(), before)
    assert.equal(repeated.status, 200)
    assert.equal(repeated.body.run.id, sent.body.run.id)
  })
}

async function conversation(s: Bench) {
  return {
    runs: (await s.platform.db.query('select * from runs_runs order by n')).rows,
    sessions: (await s.platform.db.query('select * from runs_sessions order by session_id')).rows,
    shown: await s.records.list(s.person.accountId, 'agentSessions'),
    outbox: await outboxMessages(s.platform),
  }
}

for (const router of [true, false]) {
  const named = router ? 'the rule on' : 'ROUTER=off'
  for (const pick of [false, true]) {
    test(`${named}: the question waits for the person who started the work (page message${pick ? ' with an account' : ''})`, async () => {
      const { s, accountId, starter, mine, start, take, end } = await atIssue(router)
      const first = await start({ requestId: 'opening' })
      await end(first.id, { type: 'question', text: 'Which floor?' })
      const before = await conversation(s)
      const sent = await s.post('/api/runs', {
        sessionId: first.sessionId, issueId, title: 'Revised plan', message: answer.text, agent: 'claude',
        ...(pick && { pick: { source: SHARED, machine: mine.machineId } }),
      })
      assert.deepEqual([sent.status, sent.body.error], [403, { code: 'starter_answers', message: onlyStarter }])
      assert.deepEqual(await conversation(s), before)
      assert.equal((await start({ requestId: 'opening' })).id, first.id)
      assert.deepEqual(await conversation(s), before)
      const next = await s.runs.answer(accountId, first.id, { ...answer, startedBy: starter })
      assert.match((await take(next.id)).prompt, /The third floor/)
    })
  }

  test(`${named}: the question waits for the person who started the work (Factory chat message)`, async () => {
    const q = await question(router, 'Factory chat')
    const { s, first, starter } = q
    const before = await conversation(s)
    const sent = await s.post('/api/runs', { sessionId: first.sessionId, factory: { record: null }, message: answer.text, agent: 'claude' })
    assert.deepEqual([sent.status, sent.body.error], [403, { code: 'starter_answers', message: onlyStarter }])
    assert.deepEqual(await conversation(s), before)
    const next = await s.runs.answer(s.person.accountId, first.id, { ...answer, startedBy: starter })
    await goesOn(q, next.id)
  })

  test(`${named}: the question waits for the person who started the work (earlier conversation)`, async () => {
    const { s, first, on } = await question(router, 'page', true)
    await startedBy(s, first.id, null)
    const colleague = newAccount()
    await theirsIn(s, colleague, [account('claude', OTHER)])
    const before = await conversation(s)
    await assert.rejects(s.start({ sessionId: first.sessionId, message: answer.text, startedBy: colleague }), { status: 403, code: 'starter_answers', message: onlyStarter })
    assert.deepEqual(await conversation(s), before)
    const sent = await s.post(`/api/runs/${first.id}/answer`, answer)
    assert.equal(sent.status, 200)
    assert.equal((await s.claim(on))[0]?.id, sent.body.run.id)
  })
}

for (const router of [true, false]) {
  const named = router ? 'the rule on' : 'ROUTER=off'
  for (const deleted of [true, false]) {
    test(`${named}: a question waits for the person who started the work (${deleted ? 'deleted issue' : 'issue no longer shared'})`, async () => {
      const { s, accountId, start, end } = await atIssue(router)
      const first = await start({ requestId: 'first' })
      await end(first.id, { type: 'question', text: 'Which floor?' })
      const [change] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'close', collection: 'issues', id: issueId, ...(deleted ? { op: 'delete' as const } : { op: 'patch' as const, data: { importedPrivate: true, project: null } }) }])
      assert.equal(change?.status, 'applied')
      const before = await conversation(s)
      const sent = await s.post('/api/runs', { sessionId: first.sessionId, issueId, message: answer.text })
      assert.deepEqual([sent.status, sent.body.error], [403, { code: 'starter_answers', message: onlyStarter }])
      assert.equal((await start({ requestId: 'first' })).id, first.id)
      assert.deepEqual(await conversation(s), before)
    })
  }

  for (const door of ['page', 'Factory chat'] as const) {
    test(`${named}: the starter answers a question, with or without a tool (${door})`, async () => {
      const { s, first } = await question(router, door)
      const before = await conversation(s)
      const where = door === 'page' ? { mode: 'chat' as const } : { factory: { record: null } }
      await assert.rejects(s.start({ ...where, sessionId: first.sessionId, message: answer.text, tool: { id: 'draw' } }), { status: 403, code: 'starter_answers', message: onlyStarter })
      assert.deepEqual(await conversation(s), before)
    })
  }

  test(`${named}: an earlier request still returns its run when another person has a question`, async () => {
    const { s, first } = await question(router, 'page')
    const own = await s.start({ requestId: 'mine' })
    const before = await conversation(s)
    const repeat = await s.start({ requestId: 'mine', sessionId: first.sessionId, mode: 'chat', tool: { id: 'draw' } })
    assert.equal(repeat.id, own.id)
    assert.deepEqual(await conversation(s), before)
  })
}

for (const router of [true, false]) {
  test(`${router ? 'the rule on' : 'ROUTER=off'}: a conversation of the workspace account goes on for that account`, async () => {
    const { s, accountId, mine, start } = await atIssue(router)
    const first = await start({ startedBy: accountId })
    const [run] = await s.claim(mine)
    assert.ok(run && run.id === first.id)
    await s.finish(mine, run.id, run.leaseToken, { type: 'question', text: 'Which floor?' })
    await startedBy(s, first.id, null)
    s.platform.clock.advance(1000)
    const other = await start({ sessionId: 'another' })
    const latest = (person: AccountId) => s.runs.latestForIssue(accountId, issueId, { startedBy: person })
    assert.equal((await latest(accountId))?.runId, first.id)
    assert.equal((await latest(newAccount()))?.runId, other.id)
  })
}

for (const router of [true, false]) {
  test(`${router ? 'the rule on' : 'ROUTER=off'}: a chat needs a recent version of Legan on a computer its starter can use`, async () => {
    const s = await bench({ router })
    const mine = await s.computer('Mine')
    const other = await theirsIn(s)
    await s.poll(mine, undefined, [], AGENTS, { version: '0.2.39' })
    await s.poll(other, undefined, [], AGENTS, { version: '1.0.0' })
    const before = await conversation(s)
    await assert.rejects(s.start({ mode: 'chat' }), { code: 'computer_too_old' })
    assert.deepEqual(await conversation(s), before)
  })
}
