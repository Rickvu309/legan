import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import { setPollHold } from '../machines/index.ts'
import { account, bench, MARK, REPO, type Paired } from './testing/router.ts'
import { newAccount, setup } from './testing/setup.ts'

const CHECKS = { action: 'checks', order: null, key: null, attempt: null, repository: REPO, commit: null, install: true, online: true } as WorkSpec

type Bench = Awaited<ReturnType<typeof bench>>

const five = async (s: Bench) => {
  const ids = []
  for (let i = 0; i < 5; i++) {
    ids.push((await s.start()).id)
    s.platform.clock.advance(1)
  }
  return ids
}
const states = async (s: Bench, ids: Awaited<ReturnType<typeof five>>) => (await Promise.all(ids.map(id => s.run(id)))).map(run => run.state)
const reasons = async (s: Bench, ids: Awaited<ReturnType<typeof five>>) => (await Promise.all(ids.map(id => s.run(id)))).map(run => run.queuedReason)

test('with a limit of 2, five jobs give two running and three in line, also when two polls arrive together, and the three start in order', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const [a, b, c, d, e] = await five(s) as [never, never, never, never, never]
  const line = ['Waiting for “Laptop”. This is next.', 'Waiting for “Laptop”. 1 job is ahead.', 'Waiting for “Laptop”. 2 jobs are ahead.']
  assert.deepEqual(await reasons(s, [c, d, e]), line)
  const given = (await Promise.all([s.claim(laptop), s.claim(laptop)])).flat()
  assert.deepEqual(given.map(run => run.id).toSorted(), [a, b].toSorted())
  assert.deepEqual(await states(s, [a, b, c, d, e]), ['running', 'running', 'queued', 'queued', 'queued'])
  await s.settled()
  assert.deepEqual([await reasons(s, [c, d, e]), (await s.run(c)).queuedCause], [line, 'computer_full'])
  const lease = (id: string) => given.find(run => run.id === id)?.leaseToken ?? ''
  await s.finish(laptop, a, lease(a))
  assert.deepEqual((await s.poll(laptop, undefined, [b])).flatMap(command => command.type === 'run' ? [command.run.id] : []), [c])
  await s.settled()
  assert.deepEqual(await reasons(s, [d, e]), line.slice(0, 2))
})

test('two polls that arrive together never take one job too many, however often', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const ids = await five(s)
  const given = (await Promise.all(Array.from({ length: 6 }, () => s.claim(laptop)))).flat()
  assert.equal(new Set(given.map(run => run.id)).size, 2)
  assert.equal((await states(s, ids)).filter(state => state === 'running').length, 2)
})

test('the person sets the limit from 1 to 4, a waiting job starts at once when it goes up, and nothing that runs ends when it goes down', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const put = async (atOnce: unknown, id: string = laptop.machineId) => {
    const res = await s.request('PUT', `/api/machines/${id}/at-once`, { headers: s.person.headers, body: { atOnce } })
    return [res.status, ((await res.json()) as { computer?: { atOnce: number } }).computer?.atOnce ?? null]
  }
  assert.equal((await s.records.snapshot(s.person.accountId)).records.find(r => r.collection === 'computers')?.data?.['atOnce'], 2)
  for (const wrong of [0, 5, 1.5, '3']) assert.equal((await put(wrong))[0], 400)
  assert.equal((await put(3, 'mach_another'))[0], 404)
  const ids = await five(s)
  assert.equal((await s.claim(laptop)).length, 2)
  assert.deepEqual(await put(4), [200, 4])
  assert.equal((await s.poll(laptop, undefined, ids.slice(0, 2))).length, 2)
  assert.deepEqual(await put(1), [200, 1])
  assert.deepEqual(await s.poll(laptop, undefined, ids.slice(0, 4)), [])
  assert.deepEqual(await states(s, ids), ['running', 'running', 'running', 'running', 'queued'])
})

test('a turn of the conversation starts at once on a full computer, and the same person’s second turn waits for the first', async () => {
  const s = await bench()
  const [laptop, desk] = [await s.computer('Laptop'), await s.computer('Desk')]
  await five(s)
  assert.equal((await s.claim(laptop)).length, 2)
  const turn = () => s.start({ kind: 'thread' })
  const [first, second] = [await turn(), await turn()]
  assert.deepEqual([first.queuedReason, second.queuedReason], [null, 'Legan answers your earlier message first.'])
  const given = (await Promise.all([s.claim(laptop), s.claim(desk), s.claim(laptop)])).flat()
  assert.deepEqual(given.map(run => run.id), [first.id])
  await s.finish(laptop, first.id, given[0]?.leaseToken ?? '')
  assert.deepEqual((await s.claim(laptop)).map(run => run.id), [second.id])
})

const talking = async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const begun: string[] = []
  const turns = s.runs.chatTurns({ begin: async (_tx, _account, turn) => (begun.push(turn), `Answer ${turn}`), ended: async () => true })
  const say = (turn: string) => turns.queue(s.person.accountId, turn)
  const taken = async (running: string[] = []) => (await s.poll(laptop, undefined, running)).flatMap(command => command.type === 'run' ? [command.run] : [])
  return { s, laptop, begun, say, taken }
}

test('a message in the conversation is answered at once on a full computer, one at a time, and takes no place from the jobs in line', async () => {
  const { s, laptop, begun, say, taken } = await talking()
  const ids = await five(s) as [never, never, never, never, never]
  const [a, b, c, d, e] = ids
  const [first] = await taken()
  const line = await reasons(s, [c, d, e])
  assert.deepEqual([await say('turn_1'), await say('turn_2')], [null, null])
  const [turn, ...others] = await taken([a, b])
  assert.deepEqual([turn?.prompt, others], ['Answer turn_1', []])
  assert.deepEqual(await taken([a, b, String(turn?.id)]), [])
  await s.settled()
  assert.deepEqual([begun, await reasons(s, [c, d, e])], [['turn_1'], line])
  await s.finish(laptop, a, first?.leaseToken ?? '')
  assert.deepEqual((await taken([b, String(turn?.id)])).map(run => run.id), [c])
  await s.finish(laptop, String(turn?.id), turn?.leaseToken ?? '')
  assert.deepEqual((await taken([b, c])).map(run => run.prompt), ['Answer turn_2'])
})

test('a message in the conversation goes before older jobs when a computer has room for all', async () => {
  const { s, say, taken } = await talking()
  const job = await s.start()
  await say('turn_1')
  const given = await taken()
  assert.deepEqual([given[0]?.prompt, given.slice(1).map(run => run.id)], ['Answer turn_1', [job.id]])
})

test('the end of an answer wakes the computer for the next message', async () => {
  const { s, laptop, say, taken } = await talking()
  await say('turn_1')
  const [turn] = await taken()
  await say('turn_2')
  setPollHold(s.platform, 10_000)
  const asked = Date.now()
  const next = taken([String(turn?.id)])
  await new Promise(resolve => setTimeout(resolve, 200))
  await s.finish(laptop, String(turn?.id), turn?.leaseToken ?? '')
  assert.deepEqual((await next).map(run => run.prompt), ['Answer turn_2'])
  assert.ok(Date.now() - asked < 5_000)
})

test('an answer that lost its computer does not hold back the next message, also while the computer still lists it', async () => {
  const { s, say, taken } = await talking()
  await say('turn_1')
  const [turn] = await taken()
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await taken([String(turn?.id)])
  assert.equal(await say('turn_2'), null)
  assert.deepEqual((await taken([String(turn?.id)])).map(run => run.prompt), ['Answer turn_2'])
})

const buildOn = async (s: Bench, on: Paired, lender: Paired, n: number) => {
  const { id, source } = await s.keyOf(lender, 'claude')
  const work = { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null } as WorkSpec
  return s.start({ sessionId: `wo-${n}`, prompt: 'Build it.', pick: { source, machine: on.machineId }, machineId: on.machineId, work })
}

test('a build that uses another computer’s account counts on both, so the third one lent waits in line on any computer', async () => {
  const s = await bench()
  const proxy = { proxy: { address: '100.64.0.9:47810', name: null } }
  const [desk, laptop, studio] = [await s.computer('Desk', [account('claude', null)]), await s.computer('Laptop', []), await s.computer('Studio', [])]
  const beat = (of: Paired, running: string[] = [], more: object = {}) => s.poll(of, undefined, running, undefined, more)
  await beat(desk, [], proxy)
  await s.set({ machine: desk.machineId })
  const builds = [await buildOn(s, laptop, desk, 1), await buildOn(s, studio, desk, 2), await buildOn(s, laptop, desk, 3)]
  assert.deepEqual(builds.map(run => run.queuedReason), [null, null, 'Waiting for “Desk”. This is next.'])
  const own = await s.start()
  assert.equal(own.queuedReason, 'Waiting for “Desk”. 1 job is ahead.')
  const given = (await Promise.all([beat(laptop), beat(studio), beat(laptop)])).flat().flatMap(command => command.type === 'run' ? [command.run] : [])
  assert.deepEqual(given.map(run => run.id).toSorted(), builds.slice(0, 2).map(run => run.id).toSorted())
  assert.deepEqual(await beat(desk, [], proxy), [])
  const { id = '', leaseToken = '' } = given.find(run => run.id === builds[1]?.id) ?? {}
  await s.finish(studio, id, leaseToken, { type: 'failed', error: 'No.' })
  assert.deepEqual(await beat(desk, [], proxy), [])
  assert.deepEqual((await beat(laptop, [String(builds[0]?.id)])).flatMap(command => command.type === 'run' ? [command.run.id] : []), [builds[2]?.id])
})

for (const again of [false, true]) test(`a lent build that waits ${again ? 'starts when sharing was turned off and is on again' : 'ends with the reason when sharing was turned off'} by the time its place is free`, async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk', [account('claude', null)]), await s.computer('Laptop', [])]
  const share = (on: boolean) => s.poll(desk, undefined, [], undefined, { proxy: on ? { address: '100.64.0.9:47810', name: null } : null })
  await share(true)
  const builds = [await buildOn(s, laptop, desk, 1), await buildOn(s, laptop, desk, 2), await buildOn(s, laptop, desk, 3)]
  const waiting = builds[2]!
  assert.equal(waiting.queuedReason, 'Waiting for “Laptop”. This is next.')
  const [first, second] = await s.claim(laptop)
  await share(false)
  if (again) await share(true)
  await s.finish(laptop, first!.id, first!.leaseToken, { type: 'failed', error: 'No.' })
  const given = (await s.poll(laptop, undefined, [second!.id])).flatMap(command => command.type === 'run' ? [command.run.id] : [])
  const { state, reason, error } = await s.run(waiting.id)
  assert.deepEqual([given, state, reason], again ? [[waiting.id], 'running', null] : [[], 'failed', 'proxy_off'])
  if (!again) assert.match(error ?? '', /^The proxy is off on Desk\. Run .* proxy on there, then run the work order again\.$/)
})

test('a run that lost contact keeps its place only while its computer still lists it, and its late finish is taken when the computer is full', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const [a, b, c, d] = await five(s) as [never, never, never, never]
  const given = await s.claim(laptop)
  for (const run of given) assert.equal((await s.report(laptop.token, run.id, run.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.deepEqual(await states(s, [a, b]), ['lost', 'lost'])
  const taken = async (running: string[]) => (await s.poll(laptop, undefined, running)).flatMap(command => command.type === 'run' ? [command.run.id] : [])
  assert.deepEqual(await taken([a, b]), [])
  assert.deepEqual(await taken([b]), [c])
  assert.deepEqual(await taken([c]), [d])
  const late = given.find(run => run.id === a)
  assert.equal((await s.report(laptop.token, a, late?.leaseToken ?? '', [{ seq: 2, type: 'done', text: 'Late.' }])).status, 200)
  assert.deepEqual(await states(s, [a, b, c, d]), ['done', 'lost', 'running', 'running'])
})

test('a delivery takes no place, and with ROUTER=off there is no limit', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  await five(s)
  assert.equal((await s.claim(laptop)).length, 2)
  const work = { action: 'deliver', order: 'wor_1', key: 'WO-1', attempt: 1, repository: REPO, branch: 'legan/wo-1', base: 'a'.repeat(40), head: 'b'.repeat(40), title: 'Add it', body: '', pullRequest: null } as WorkSpec
  const delivery = await s.start({ sessionId: 'wo', machineId: laptop.machineId, work })
  assert.deepEqual([delivery.queuedReason, (await s.claim(laptop)).map(run => run.id)], [null, [delivery.id]])
  const off = await bench({ router: false })
  const desk = await off.computer('Desk', [account('claude', MARK)])
  await five(off)
  assert.equal((await off.claim(desk)).length, 5)
})

test('a waiting job keeps its place when the server starts again, and the running ones still count', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const ids = await five(s) as [never, never, never, never, never]
  const [a, b, c, d, e] = ids
  const given = await s.claim(laptop)
  const before = await reasons(s, ids)
  const again = await setup({ database: s.platform.database, start: s.platform.clock.now() })
  const now = async (list: typeof ids) => {
    again.platform.clock.advance(5_000)
    for (let i = 0; i < 5; i++) await again.runs.sweep()
    const runs = await Promise.all(list.map(id => again.runs.get(s.person.accountId, id)))
    return [runs.map(run => run?.state), runs.map(run => run?.queuedReason)]
  }
  assert.deepEqual(await now(ids), [['running', 'running', 'queued', 'queued', 'queued'], before])
  const taken = async (running: string[]) => (await again.claim(laptop.token, running)).map(run => run.id)
  assert.deepEqual(await taken([a, b]), [])
  assert.equal((await again.report(laptop.token, a, given.find(run => run.id === a)?.leaseToken ?? '', [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Done.' }])).status, 200)
  assert.deepEqual(await taken([b]), [c])
  assert.deepEqual((await now([d, e] as never))[1], ['Waiting for “Laptop”. This is next.', 'Waiting for “Laptop”. 1 job is ahead.'])
})

test('checks count toward the limit like a build', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const builds = []
  for (const n of [1, 2, 3]) builds.push((await buildOn(s, laptop, laptop, n)).id)
  await s.platform.db.query("update runs_runs set kind = 'checks' where id = any($1)", [builds])
  const chat = await s.start()
  assert.equal(chat.queuedReason, 'Waiting for “Laptop”. 1 job is ahead.')
  assert.deepEqual((await s.claim(laptop)).map(run => run.id), builds.slice(0, 2))
})

test('a build that waits for a newer Legan holds no place, so the other jobs on that computer start', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  for (const n of [1, 2]) await buildOn(s, laptop, laptop, n)
  await s.poll(laptop, undefined, ['held'], undefined, { repos: undefined, commands: undefined })
  await s.settled()
  const chat = await s.start()
  const given = (await s.poll(laptop, undefined, [], undefined, { repos: undefined, commands: undefined })).flatMap(command => command.type === 'run' ? [command.run.id] : [])
  assert.deepEqual([chat.queuedReason, given], [null, [chat.id]])
})

test('another person’s turn of the conversation does not wait for mine', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const colleague = newAccount()
  const theirs = await s.computer('Theirs', undefined, undefined, colleague)
  const mine = await s.start({ kind: 'thread' })
  const other = await s.start({ kind: 'thread', startedBy: colleague })
  assert.deepEqual([mine.queuedReason, other.queuedReason], [null, null])
  assert.deepEqual((await Promise.all([s.claim(laptop), s.claim(theirs)])).flat().map(run => run.id), [mine.id, other.id])
})

test('with 1 at once, work whose lookup fails stays queued without a place, and starts within the limit once the lookup answers', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  assert.equal((await s.request('PUT', `/api/machines/${laptop.machineId}/at-once`, { headers: s.person.headers, body: { atOnce: 1 } })).status, 200)
  let fails = true
  const unread = await s.start()
  s.platform.clock.advance(1)
  s.runs.material(async (_tx, run) => {
    if (fails && run.runId === unread.id) throw new Error('The lookup failed')
    return null
  })
  const next = await s.start()
  setPollHold(s.platform, 4000)
  const [started] = await s.claim(laptop)
  assert.equal(started?.id, next.id, 'the same poll looks again')
  setPollHold(s.platform, 0)
  assert.deepEqual(await states(s, [unread.id, next.id]), ['queued', 'running'])
  fails = false
  assert.deepEqual(await s.poll(laptop, undefined, [next.id]), [], 'the place is taken')
  await s.finish(laptop, next.id, started?.leaseToken ?? '')
  assert.deepEqual((await s.claim(laptop)).map(run => run.id), [unread.id])
})

test('a try of the checks waits in line on a full computer and starts when a place is free, and a delivery does not wait for it', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const [first, second] = [await s.start(), await s.start()]
  const given = await s.claim(laptop)
  assert.equal(given.length, 2)
  const tried = await s.start({ sessionId: 'checks', machineId: laptop.machineId, work: CHECKS })
  assert.deepEqual([tried.state, tried.queuedCause, tried.queuedReason], ['queued', 'computer_full', 'Waiting for “Laptop”. This is next.'])
  const deliver = { action: 'deliver', order: 'wor_1', key: 'WO-1', attempt: 1, repository: REPO, branch: 'legan/wo-1', base: 'a'.repeat(40), head: 'b'.repeat(40), title: 'Add it', body: '', pullRequest: null } as WorkSpec
  const delivery = await s.start({ sessionId: 'wo', machineId: laptop.machineId, work: deliver })
  const taken = async (running: string[]) => (await s.poll(laptop, undefined, running)).flatMap(command => command.type === 'run' ? [command.run.id] : [])
  assert.deepEqual(await taken([first.id, second.id]), [delivery.id])
  await s.finish(laptop, first.id, given.find(run => run.id === first.id)?.leaseToken ?? '')
  assert.deepEqual(await taken([second.id, delivery.id]), [tried.id])
  assert.match((await s.start()).queuedReason ?? '', /^Waiting for “Laptop”/, 'the try holds the place')
})

test('nothing about a try of the checks is kept as a session, however it ends', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const kept = async () => (await s.platform.db.query('select session_id from runs_sessions where session_id = $1', ['checks'])).rows
  const tried = await s.start({ sessionId: 'checks', machineId: laptop.machineId, work: CHECKS })
  const [given] = await s.claim(laptop)
  assert.equal(given?.id, tried.id)
  await s.finish(laptop, tried.id, given?.leaseToken ?? '')
  assert.ok((await s.run(tried.id)).endedAt)
  assert.deepEqual(await kept(), [])
})
