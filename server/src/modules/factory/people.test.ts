import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestCase, TestRun, WorkSpec } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { setStarter } from '../runs/testing/kept.ts'
import { HEAD, REPO, setupBuilds } from './testing/builds.ts'
import { setupDeliveries } from './testing/deliveries.ts'
import { setupPresses } from './testing/presses.ts'
import { everythingOf, factoryMember, fixtureColleague, giveDeskTo, jobsOf, removeDesk, saidBy, setupBuilt, somebodyElse, theirsAndGone } from './testing/twoPeople.ts'

type Action = WorkSpec['action']
type Answer = { status: number; body: object }
type Way = { prefix?: (s: Base) => string; action: Action; make: () => Promise<Base>; ask: (s: Base, id?: string) => Promise<Answer> }
type Base = Awaited<ReturnType<typeof setupBuilds>>

const way = <S extends Base>(action: Action, make: () => Promise<S>, ask: (s: S, id: string) => Promise<Answer>, prefix?: (s: S) => string): Way => ({ action, make, ...(prefix && { prefix: (s: Base) => prefix(s as S) }), ask: (s, id = 'go') => ask(s as S, id) })
const at = ({ platform }: Base) => platform.clock.now().toISOString()

async function setupTests(router: boolean) {
  const s = await setupBuilt({ router })
  const made = await s.call<{ testCase: TestCase }>(s.person, 'POST', '/factory/test-cases', { requestId: 'case', project: 'portal', title: 'Pay', preconditions: 'One invoice.', requirement: s.requirement.id, criterion: 'c1', steps: [{ id: 's1', action: 'Pay the invoice.', expected: 'It shows as paid.' }], proof: 'command' })
  const run = await s.call<{ testRun: TestRun }>(s.person, 'POST', '/factory/test-runs', { requestId: 'run', project: 'portal', title: 'Release 1', cases: [made.body.testCase.id], attempt: s.attemptId, workOrder: s.id })
  return { ...s, testRun: run.body.testRun.id }
}

async function setupDelivered() {
  const s = await setupDeliveries()
  return { ...s, delivered: (await s.deliverAs('d1', { seenAt: at(s) })).id }
}

async function setupAsked() {
  const s = await setupBuilds()
  assert.equal((await s.press('asked')).status, 200)
  const [build] = await s.desk.claim()
  assert.ok(build)
  await s.desk.asks(build, 'Which mail?')
  return { ...s, build }
}

const SAVED: Record<string, Way> = {
  'the answer to a build that asks': way('build', setupAsked, s => s.settle(s.call(s.person, 'POST', `/runs/${s.build.id}/answer`, { requestId: 'answer', text: 'The first.' }))),
  'a test by the agent, with the rule on': way('test', () => setupTests(true), (s, id) => s.settle(s.call(s.person, 'POST', `/factory/test-runs/${s.testRun}/agent`, { requestId: id, act: 'start' })), s => `test-agent:${s.testRun}:`),
  'a test by the agent, with ROUTER=off': way('test', () => setupTests(false), (s, id) => s.settle(s.call(s.person, 'POST', `/factory/test-runs/${s.testRun}/agent`, { requestId: id, act: 'start' }))),
  'the online checks of a build': way('checks', setupBuilt, (s, id) => s.settle(s.call(s.person, 'POST', `/factory/attempts/${s.attemptId}/checks`, { requestId: id })), s => `press:${s.attemptId}:`),
  'a delivery': way('deliver', setupDeliveries, (s, id) => s.settle(s.deliver(id)), s => `delivery:${s.attemptId}:`),
  'a check of the pull request': way('deliver', setupDelivered, (s, id) => s.settle(s.refresh(s.delivered, id)), s => `delivery-refresh:${s.delivered}:`),
}

for (const [name, { action, make, ask }] of Object.entries(SAVED)) {
  const refused = async (s: Base) => {
    const before = await everythingOf(s)
    const said = saidBy(await ask(s))
    assert.deepEqual([said.status, said.code], [409, 'machine_revoked'])
    assert.deepEqual(await everythingOf(s), before)
    return said
  }

  test(`Legan sends ${name} to the same computer after it is linked again`, async () => {
    const s = await make()
    const next = await s.computer(s.person, 'New desk', s.desk.token)
    assert.notEqual(next.machineId, s.desk.machineId)
    const before = (await jobsOf(s, action)).length
    assert.equal((await ask(s)).status, 200)
    const [job, ...more] = (await jobsOf(s, action)).slice(before)
    assert.deepEqual([job?.person, more], [s.person.accountId, []])
    const [run, ...others] = await next.claim()
    assert.deepEqual([run?.id, run?.work?.action, others], [job?.id, action, []])
    if (action === 'build') assert.match(run?.prompt ?? '', /Which mail\?[^]*The first\.$/)
    assert.equal((await s.attempt(1)).target.machine, s.desk.machineId)
  })

  test(`Legan gives the same reason for refusing ${name} when the computer is removed or its new entry belongs to someone else`, async () => {
    const gone = await make()
    await removeDesk(gone)
    const expected = await refused(gone)
    if (action === 'checks' || action === 'test') assert.equal(expected.message, 'The computer this build ran on was removed from Legan. Build again on another computer, or try again once that computer is connected to your account.')
    const s = await make()
    const next = await s.computer(s.person, 'New desk', s.desk.token)
    await giveDeskTo(s, somebodyElse(), next.machineId)
    assert.deepEqual(await refused(s), expected)
    assert.deepEqual(await next.claim(), [])
  })
}

test('a new attempt on the same computer uses the reviewed commit after linking again', async () => {
  const s = await setupDeliveries({ decision: 'changes_requested' })
  const next = await s.computer(s.person, 'New desk', s.desk.token)
  const { status, body } = await s.press('again')
  assert.equal(status, 200)
  assert.deepEqual(body.attempt.builtOn, { attempt: 1, how: 'commit' })
  const [run] = await next.claim()
  assert.ok(run?.work?.action === 'build')
  assert.equal(run.work.from, HEAD)
})

const WAYS: Record<string, Way> = {
  'a build, with the rule on': way('build', () => setupBuilds({}, { router: true }), (s, id) => s.press(id), s => `attempt:${s.id}:`),
  'a build, with ROUTER=off': way('build', () => setupBuilds({}, { router: false }), (s, id) => s.press(id)),
  'a build that names a computer and no account': way('build', () => setupBuilds({}, { router: true }), (s, id) => s.settle(s.call(s.person, 'POST', `/factory/work-orders/${s.id}/attempts`, { requestId: id, pick: { agent: 'claude', machine: s.desk.machineId } }))),
  'a try of the checks': way('checks', setupBuilds, (s, id) => s.settle(s.call(s.person, 'POST', '/factory/checks', { requestId: id, machine: s.desk.machineId, repository: REPO })), () => 'try:'),
  ...SAVED,
}

for (const [name, { action, make, ask, prefix }] of Object.entries(WAYS)) {
  if (!prefix) continue
  test(`a second person starts ${name} with the same request id and each retry gets its own answer`, async t => {
    let person: AccountId | undefined
    const start = identity.start.bind(identity)
    t.mock.method(identity, 'start', (...args: Parameters<typeof start>) => {
      const people = start(...args)
      const read = people.requireReader
      people.requireReader = async ctx => {
        const reader = await read(ctx)
        return person ? { ...reader, person } : reader
      }
      return people
    })
    const s = await make()
    const workspace = s.person.accountId
    const request = 'same-request'
    await s.parts.store.once(workspace, prefix(s) + request, async () => ({ id: 'old-answer', target: { agent: 'claude' }, ...(action === 'checks' && { machine: s.desk.machineId }) }))
    const first = await ask(s, request)
    assert.equal(first.status, 200)
    assert.match(JSON.stringify(first.body), /old-answer/)
    const before = (await jobsOf(s, action)).length
    person = await factoryMember(s)
    await giveDeskTo(s, person)
    const second = await ask(s, request)
    assert.equal(second.status, 200, JSON.stringify(second.body))
    assert.notDeepEqual(second, first)
    assert.deepEqual(await ask(s, request), second)
    assert.deepEqual((await jobsOf(s, action)).slice(before).map(job => job.person), [person])
    person = undefined
    await giveDeskTo(s, null)
    assert.deepEqual(await ask(s, request), first)
  })
}

for (const [name, { action, make, ask }] of Object.entries(WAYS)) {
  test(`${name}: on somebody else’s computer it is refused with the words for a removed one, and nothing changes`, async () => {
    const { theirs, gone, bench } = await theirsAndGone(make, async s => {
      const before = await everythingOf(s)
      return { said: saidBy(await ask(s)), before, after: await everythingOf(s) }
    })
    assert.equal(gone.said.code, 'machine_revoked')
    assert.deepEqual(theirs.said, gone.said)
    assert.doesNotMatch(theirs.said.message ?? '', /Desk|add it again|connect it again/i)
    assert.deepEqual(theirs.after, theirs.before)
    assert.deepEqual(await bench.desk.claim(), [])
  })

  test(`${name}: on the person’s own computer it starts, and the job is kept as theirs`, async () => {
    const s = await make()
    const before = (await jobsOf(s, action)).length
    assert.equal((await ask(s)).status, 200)
    const [job, ...more] = (await jobsOf(s, action)).slice(before)
    assert.deepEqual([job?.person, more], [s.person.accountId, []])
    assert.deepEqual((await s.desk.claim()).map(run => run.id), [job?.id])
  })
}

const HANDED = ['a build, with the rule on', 'a build, with ROUTER=off', 'a test by the agent, with the rule on', 'the online checks of a build', 'a try of the checks', 'a delivery', 'a check of the pull request']
const STARTER_UNKNOWN = 'runs.starter_unknown'

for (const name of HANDED) {
  const { action, make, ask } = WAYS[name]!
  const waiting = async () => {
    const s = await make()
    assert.equal((await ask(s)).status, 200)
    const last = async () => (await jobsOf(s, action)).at(-1)!
    return { s, last, id: (await last()).id }
  }

  test(`${name}: while it waits its computer becomes somebody else’s: it is not handed out, and ends with the words for a removed one`, async () => {
    const { s, last } = await waiting()
    await giveDeskTo(s, somebodyElse())
    assert.deepEqual(await s.desk.claim(), [])
    const { state, reason, error } = await last()
    assert.deepEqual([state, reason], ['failed', 'machine_revoked'])
    assert.doesNotMatch(error ?? '', /Desk|somebody else|add it again|connect it again/i)
  })

  test(`${name}: a job that Legan sends again after its computer was lost keeps its starter`, async () => {
    const { s, last, id } = await waiting()
    const colleague = await fixtureColleague(s)
    await giveDeskTo(s, colleague)
    await setStarter(s.platform.db, s.person.accountId, colleague)
    for (let i = 0; i < 2; i++) {
      assert.deepEqual((await s.desk.claim()).map(run => run.id), [id])
      await s.lose()
      assert.equal((await last()).person, colleague)
    }
  })

  test(`${name}: a job from before persons were kept goes on in an account with one person, also after its computer was lost`, async () => {
    const { s, id } = await waiting()
    await setStarter(s.platform.db, s.person.accountId, null)
    for (let i = 0; i < 2; i++) {
      assert.deepEqual((await s.desk.claim()).map(run => run.id), [id])
      await s.lose()
    }
  })
}

for (const name of ['the online checks of a build', 'a delivery', 'a check of the pull request']) {
  const { action, make, ask } = WAYS[name]!
  test(`${name}: without a person of its own it counts as the starter’s of the attempt’s build`, async () => {
    const s = await make()
    assert.equal((await ask(s)).status, 200)
    const colleague = await fixtureColleague(s)
    await giveDeskTo(s, colleague)
    await setStarter(s.platform.db, s.person.accountId, colleague, { build: true })
    const id = (await jobsOf(s, action)).at(-1)!.id
    await setStarter(s.platform.db, s.person.accountId, null, { id })
    assert.deepEqual((await s.desk.claim()).map(run => run.id), [id])
  })

  test(`${name}: without a person of its own, and with a build that somebody else started, it is not handed out`, async () => {
    const s = await make()
    assert.equal((await ask(s)).status, 200)
    await setStarter(s.platform.db, s.person.accountId, somebodyElse(), { build: true })
    const id = (await jobsOf(s, action)).at(-1)!.id
    await setStarter(s.platform.db, s.person.accountId, null, { id })
    assert.deepEqual(await s.desk.claim(), [])
    assert.equal((await jobsOf(s, action)).at(-1)?.reason, 'machine_revoked')
  })

  test(`${name}: a job for which no starter is known writes one line in the log`, async () => {
    const s = await make()
    assert.equal((await ask(s)).status, 200)
    await giveDeskTo(s, await fixtureColleague(s))
    await setStarter(s.platform.db, s.person.accountId, null)
    const id = (await jobsOf(s, action)).at(-1)!.id
    assert.deepEqual((await s.desk.claim()).map(run => run.id), [id])
    assert.deepEqual(s.platform.logs.filter(line => line['event'] === STARTER_UNKNOWN).map(line => line['runId']), [id])
  })
}

for (const name of ['the online checks of a build', 'a try of the checks', 'a delivery']) {
  const { make, ask } = WAYS[name]!
  test(`${name}: a second press while the first person’s job runs leaves that job as it is`, async () => {
    const s = await make()
    assert.equal((await ask(s)).status, 200)
    assert.equal((await s.desk.claim()).length, 1)
    await s.platform.outbox.drain()
    await giveDeskTo(s, somebodyElse())
    const before = await everythingOf(s)
    await ask(s, 'again')
    assert.deepEqual(await everythingOf(s), before)
  })
}

const ENDS = [['the online checks of a build', 'checks_changed'], ['a try of the checks', 'timed_out'], ['a delivery', 'gh_signed_out']] as const

for (const [name, reason] of ENDS) {
  const { action, make, ask } = WAYS[name]!
  test(`${name}: the same press after the first person’s job has ended is refused with the words for a removed one, and nothing changes`, async () => {
    const { theirs, gone } = await theirsAndGone(async () => {
      const s = await make()
      assert.equal((await ask(s)).status, 200)
      const [run] = await s.desk.claim()
      assert.ok(run)
      assert.equal(await s.desk.report(run, [{ seq: 1, type: 'failed', error: 'It ended.', reason }]), 200)
      assert.equal((await jobsOf(s, action)).at(-1)?.state, 'failed')
      return s
    }, async s => {
      const before = await everythingOf(s)
      return { said: saidBy(await ask(s, 'again')), before, after: await everythingOf(s) }
    })
    assert.equal(gone.said.code, 'machine_revoked')
    assert.deepEqual(theirs.said, gone.said)
    assert.deepEqual(theirs.after, theirs.before)
  })
}

test('a job that waits for the person’s own computer names it when that one is removed, and says to connect it again', async () => {
  const { make, ask } = WAYS['a delivery']!
  const s = await make()
  assert.equal((await ask(s)).status, 200)
  await s.settle(s.machines.revoke(s.person.accountId, s.desk.machineId))
  const job = (await jobsOf(s, 'deliver')).at(-1)
  assert.equal(job?.reason, 'machine_revoked')
  assert.match(job?.error ?? '', /^“Desk” is no longer linked to Legan.*Connect it again/)
})

test('a colleague’s job goes to the colleague’s own computer, and never to the first person’s', async () => {
  const s = await setupBuilds()
  const laptop = await s.computer(s.person, 'Laptop')
  const colleague = await factoryMember(s)
  await giveDeskTo(s, colleague, laptop.machineId)
  const start = (machineId: typeof laptop.machineId, sessionId: string) => s.settle(s.runs.start(s.person.accountId, {
    sessionId, message: 'Try the checks', machineId, startedBy: colleague,
    work: { action: 'checks', order: null, key: null, attempt: null, repository: REPO, commit: null, install: true, online: true },
  }))
  const { id } = await start(laptop.machineId, 'theirs')
  assert.deepEqual(await s.desk.claim(), [])
  assert.deepEqual((await laptop.claim()).map(run => run.id), [id])
  assert.equal((await jobsOf(s, 'checks')).at(-1)?.person, colleague)
  await assert.rejects(start(s.desk.machineId, 'mine'), { code: 'machine_revoked' })
})

async function setupLook(kind: 'timer' | 'comparison') {
  const s = await setupPresses()
  const [first = ''] = kind === 'comparison' ? await s.review(1) : []
  await s.see(await s.open(), kind === 'comparison' ? 'merged' : 'open')
  const look = async () => {
    s.platform.clock.advance(31 * 60_000)
    await s.desk.claim()
    await s.askGitHub()
  }
  const said = async () => (kind === 'timer' ? (await s.delivery())?.unseen?.reason : (await s.orderOf(first)).data.fits?.old?.why) ?? null
  const builtBy = (who: AccountId) => setStarter(s.platform.db, s.person.accountId, who, { build: true })
  return { ...s, look, said, builtBy, action: (kind === 'timer' ? 'deliver' : 'compare') as Action }
}

for (const kind of ['timer', 'comparison'] as const) {
  const name = kind === 'timer' ? 'the check of a pull request that Legan starts' : 'a comparison'

  test(`${name} asks nothing of somebody else’s computer, says it was removed, and does not ask again`, async () => {
    const s = await setupLook(kind)
    const before = (await jobsOf(s, s.action)).length
    await giveDeskTo(s, somebodyElse())
    await s.look()
    assert.equal(await s.said(), 'machine_revoked')
    await s.look()
    assert.equal((await jobsOf(s, s.action)).length, before)
    const table = kind === 'timer' ? 'select next_at as due from factory_pulls' : 'select due_at as due from factory_compares'
    assert.deepEqual((await s.platform.db.query<{ due: Date | null }>(table)).rows.map(row => row.due), [null])
  })

  test(`${name} that waits is not handed to a computer that became somebody else’s, and is not asked for again`, async () => {
    const s = await setupLook(kind)
    await s.look()
    const { length } = await jobsOf(s, s.action)
    await giveDeskTo(s, somebodyElse())
    assert.deepEqual(await s.desk.claim(), [])
    await s.platform.outbox.drain()
    assert.equal((await jobsOf(s, s.action)).at(-1)?.reason, 'machine_revoked')
    assert.equal(await s.said(), 'machine_revoked')
    await s.look()
    assert.deepEqual([(await jobsOf(s, s.action)).length, await s.said()], [length, 'machine_revoked'])
  })

  test(`${name} belongs to the person who started the build, and goes to that person’s computer`, async () => {
    const s = await setupLook(kind)
    const colleague = await fixtureColleague(s)
    await giveDeskTo(s, colleague)
    await s.builtBy(colleague)
    await s.look()
    const job = (await jobsOf(s, s.action)).at(-1)
    assert.equal(job?.person, colleague)
    assert.deepEqual((await s.desk.claim()).map(run => run.id), [job?.id])
  })
}

test('a comparison leaves out a result whose build somebody else started', async () => {
  const s = await setupPresses()
  const [mine = '', theirs = ''] = await s.review(2)
  await setStarter(s.platform.db, s.person.accountId, somebodyElse(), { build: true, order: theirs })
  await s.see(await s.open(), 'merged')
  await s.desk.claim()
  await s.askGitHub()
  const work = (await s.desk.claim()).map(run => run.work).find(one => one?.action === 'compare')
  assert.deepEqual(work?.action === 'compare' && work.results.map(one => one.order), [mine])
})

async function setupLine() {
  const s = await setupPresses()
  const laptop = await s.computer(s.person, 'Laptop')
  const next = await s.add([s.id])
  assert.deepEqual((await s.pressAll([next], { pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })).body.press.waiting, [next])
  const opened = await s.open()
  return { ...s, laptop, next, merge: () => s.see(opened, 'merged') }
}

test('an order that starts from the line belongs to the person who pressed, and goes to that person’s computer', async () => {
  const s = await setupLine()
  const colleague = await fixtureColleague(s)
  await giveDeskTo(s, colleague, s.laptop.machineId)
  await s.platform.db.query('update factory_presses set who = $2 where account_id = $1', [s.person.accountId, colleague])
  await s.merge()
  const job = (await jobsOf(s, 'build')).at(-1)
  assert.equal(job?.person, colleague)
  assert.deepEqual((await s.laptop.claim()).map(run => run.id), [job?.id])
})

const lineAfter = async (change: (s: Awaited<ReturnType<typeof setupLine>>) => Promise<unknown>) => {
  const s = await setupLine()
  await change(s)
  await s.merge()
  return { why: await s.why(s.next), attempts: (await s.orderOf(s.next)).data.attempts }
}

test('an order in line whose computer became somebody else’s stays there and says what it says for a removed one', async () => {
  const gone = await lineAfter(s => s.settle(s.machines.revoke(s.person.accountId, s.laptop.machineId)))
  assert.equal(gone.why?.kind === 'refused' && gone.why.reason, 'machine_revoked')
  assert.deepEqual(await lineAfter(s => giveDeskTo(s, somebodyElse(), s.laptop.machineId)), gone)
})

test('target and checks give the same answer for another person’s computer and a removed one', async () => {
  const s = await setupBuilds()
  const { accountId } = s.person
  const machine = s.desk.machineId
  const ask = () => s.platform.db.tx(async tx => [
    await s.machines.target(tx, accountId, accountId, { machine, account: s.desk.account, repository: REPO, model: null }),
    await s.machines.checksBlock(tx, accountId, accountId, { machine, repository: REPO }),
  ])
  await giveDeskTo(s, somebodyElse())
  const theirs = await ask()
  await s.settle(s.machines.revoke(accountId, machine))
  assert.deepEqual(theirs, await ask())
})

test('an unconfirmed delivery is not sent again when the computer changes owner', async () => {
  const s = await setupDeliveries()
  assert.equal((await s.settle(s.deliver('first'))).status, 200)
  assert.equal((await s.desk.claim()).length, 1)
  await giveDeskTo(s, somebodyElse())
  s.platform.clock.advance(1000)
  assert.deepEqual(await s.desk.claim(), [])
  assert.equal((await jobsOf(s, 'deliver')).at(-1)?.reason, 'machine_revoked')
})
