import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer, SourcePick, WorkSpec } from '../../../../shared/index.ts'
import type { MachineId } from '../../platform/index.ts'
import { HOME, HOME_LABEL, orderBench, PAID, WORK, type OrderBench } from './testing/order.ts'
import { account, MARK, REPO } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const HOUR = 60 * 60_000

const at = (s: OrderBench, hours: number) => new Date(s.platform.clock.now().getTime() + hours * HOUR).toISOString()

async function rest(s: OrderBench, source: string, until: string, reached = true) {
  s.platform.clock.advance(1)
  await s.tell(source === WORK ? s.laptop : s.desktop, { more: { left: [{ agent: 'claude', window: 'five_hour', used: reached ? 100 : 3, resetsAt: until, agoMs: 0, reached }] } })
}

const skipped = (source: string, until: string) => ({ source, until })

test('new work goes to the next account while the first rests, says what was skipped, and goes to the first again when it is back', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  const until = at(s, 2)
  await rest(s, WORK, until)
  const moved = await s.start()
  assert.partialDeepStrictEqual(await s.run(moved.id), { state: 'queued', queuedReason: null, choice: { source: HOME, label: HOME_LABEL, reason: 'default_agent', order: { skipped: [skipped(WORK, until)] } } })
  assert.deepEqual((await s.beat(s.laptop)).map(({ id }) => id), [])
  const [job] = await s.beat(s.desktop)
  assert.equal(job?.id, moved.id)
  await s.finish(s.desktop, moved.id, job.leaseToken)
  s.platform.clock.advance(2 * HOUR + 1)
  const back = await s.start()
  const { choice } = await s.run(back.id)
  assert.deepEqual([choice?.source, choice?.order], [WORK, undefined])
})

test('the account set for one kind of work wins, and only that kind of work begins there', async () => {
  const s = await orderBench()
  await s.save({ claude: [{ source: WORK }, { source: HOME }] }, { routes: { message: { agent: 'claude', source: HOME, model: 'opus' } } })
  const chat = await s.start()
  const document = await s.start({ documentId: 'doc-1' })
  assert.deepEqual([(await s.run(chat.id)).choice?.source, (await s.run(document.id)).choice?.source], [WORK, WORK])
  const answer = await s.runs.resolve(s.person.accountId, { kind: 'message', pick: null }, { person: s.person.accountId })
  assert.deepEqual([answer.chosen?.source, answer.chosen?.reason, answer.chosen?.order], [HOME, 'your_setting', undefined])
  const until = at(s, 1)
  await rest(s, HOME, until)
  const next = await s.runs.resolve(s.person.accountId, { kind: 'message', pick: null }, { person: s.person.accountId })
  assert.deepEqual([next.chosen?.source, next.chosen?.model, next.chosen?.order], [WORK, 'opus', { skipped: [skipped(HOME, until)] }])
})

test('work that waits moves when its account begins to rest, and back when that one is there again', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  const first = await s.start()
  assert.equal((await s.run(first.id)).choice?.source, WORK)
  await rest(s, HOME, at(s, 5))
  const until = at(s, 2)
  await rest(s, WORK, until)
  await s.settled()
  const waits = await s.run(first.id)
  assert.partialDeepStrictEqual(waits, { state: 'queued', queuedCause: 'plan_limit', queuedReason: 'Every account in your order for Claude Code has reached its limit. The work begins when the first one is back.', choice: { source: WORK, order: { until } } })
  assert.equal(waits.choice?.order?.skipped.length, 2)
  assert.deepEqual([...await s.beat(s.laptop), ...await s.beat(s.desktop)], [])
  s.platform.clock.advance(1)
  assert.deepEqual((await s.poll(s.desktop, undefined, [], [], { left: [{ agent: 'claude', window: 'five_hour', used: 3, resetsAt: at(s, 5), agoMs: 0, reached: false }] })), [])
  await s.settled()
  assert.partialDeepStrictEqual(await s.run(first.id), { state: 'queued', choice: { source: HOME, order: { skipped: [skipped(WORK, until)] } } })
  await rest(s, WORK, at(s, 5), false)
  const run = await s.run(first.id)
  assert.deepEqual([run.state, run.machineId, run.choice?.source, run.choice?.order], ['running', s.laptop.machineId, WORK, undefined])
})

test('work that waits for a limit begins by itself when the first account is back', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  await rest(s, WORK, at(s, 3))
  await rest(s, HOME, at(s, 1))
  const { id } = await s.start()
  assert.equal((await s.run(id)).queuedCause, 'plan_limit')
  s.platform.clock.advance(HOUR + 1)
  assert.deepEqual((await s.beat(s.desktop)).map(run => [run.id, run.model]), [[id, null]])
  const run = await s.run(id)
  assert.deepEqual([run.state, run.choice?.source, run.choice?.order?.skipped.map(one => one.source)], ['running', HOME, [WORK]])
})

test('a conversation moves with its earlier messages when its account rests, and stays on the new one', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  const first = await s.start({ sessionId: 'talk', message: 'The first question' })
  const [one] = await s.beat(s.laptop)
  assert.ok(one)
  await s.finish(s.laptop, first.id, one.leaseToken, { type: 'done', text: 'The first answer.' })
  await rest(s, WORK, at(s, 2))
  const second = await s.start({ sessionId: 'talk', message: 'The second question' })
  const [two] = await s.beat(s.desktop)
  assert.equal(two?.id, second.id)
  assert.equal(two.resumeSessionId, undefined)
  assert.match(two.prompt, /The first question[^]*The first answer\.[^]*The second question/)
  assert.equal((await s.run(second.id)).choice?.order?.anew, true)
  await s.finish(s.desktop, second.id, two.leaseToken)
  s.platform.clock.advance(3 * HOUR)
  const third = await s.start({ sessionId: 'talk', message: 'The third question' })
  const { choice } = await s.run(third.id)
  assert.deepEqual([choice?.source, choice?.reason, choice?.order], [HOME, 'continues', undefined])
})

test('a conversation whose account was picked by hand stays there, in line or not', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  await rest(s, WORK, at(s, 2))
  const picked = await s.start({ sessionId: 'talk', pick: { source: WORK } })
  await s.settled()
  assert.deepEqual([(await s.run(picked.id)).choice?.source, (await s.run(picked.id)).choice?.order], [WORK, undefined])
  const [job] = await s.beat(s.laptop)
  assert.ok(job)
  await s.finish(s.laptop, picked.id, job.leaseToken)
  const next = await s.start({ sessionId: 'talk' })
  assert.deepEqual([(await s.run(next.id)).choice?.source, (await s.run(next.id)).choice?.reason], [WORK, 'continues'])
})

test('a job that the order sends to an account of the hub names it, also in its next message, and a job without an order does not', async () => {
  const s = await orderBench()
  await s.join()
  const hub = { source: s.HUB, account: 'acc-1', paid: { at: PAID } }
  await s.orderIs({ source: WORK }, hub)
  await rest(s, WORK, at(s, 2))
  const first = await s.start({ sessionId: 'talk' })
  const [job] = await s.beat(s.laptop)
  assert.deepEqual([job?.id, job?.hub?.account, job?.model], [first.id, 'acc-1', null])
  assert.partialDeepStrictEqual(await s.run(first.id), { choice: { source: s.HUB, label: 'Work key' } })
  await s.finish(s.laptop, first.id, job!.leaseToken)
  await s.start({ sessionId: 'talk' })
  const [again] = await s.beat(s.laptop)
  assert.equal(again?.hub?.account, 'acc-1')
  await s.finish(s.laptop, again!.id, again!.leaseToken)
  await s.save({})
  await s.start({ pick: { source: s.HUB } })
  const [plain] = await s.beat(s.laptop)
  assert.ok(plain?.hub && !('account' in plain.hub))
  await s.finish(s.laptop, plain.id, plain.leaseToken)
  await s.start({ pick: { source: s.HUB, account: 'acc-2' } })
  const [named] = await s.beat(s.laptop)
  assert.equal(named?.hub?.account, 'acc-2', 'an account of the hub can be picked by hand')
  await assert.rejects(s.start({ pick: { source: s.HUB, account: 'gone' } }), /isn’t on any of your computers now/)
})

test('an account of the hub that was removed is not replaced by another one in a conversation', async () => {
  const s = await orderBench()
  await s.join()
  await s.orderIs({ source: s.HUB, account: 'acc-1', paid: { at: PAID } })
  const first = await s.start({ sessionId: 'talk' })
  const [job] = await s.beat(s.laptop)
  await s.finish(s.laptop, first.id, job!.leaseToken)
  await s.tell(s.desktop, { more: { hub: { rev: null, state: { address: '100.64.0.9:47820', version: '0.2.216', accounts: [{ id: 'acc-2', label: 'Local model', kind: 'local', form: 'anthropic', on: true }], callers: [] } } } })
  const next = await s.start({ sessionId: 'talk' })
  await s.settled()
  assert.deepEqual(await s.beat(s.laptop), [])
  assert.equal((await s.run(next.id)).queuedCause, 'source_gone')
})

test('work that stopped at a limit is offered the next account of the order with its cost, also when its account was picked by hand', async () => {
  const s = await orderBench()
  const key = { source: await s.keySource(), paid: { at: PAID, rev: 1 } }
  await s.orderIs({ source: WORK }, key, { source: HOME })
  const stop = async (session: string, pick: SourcePick | null) => {
    const { id } = await s.start({ sessionId: session, pick })
    const [job] = await s.beat(s.laptop)
    assert.equal(job?.id, id)
    await s.finish(s.laptop, id, job.leaseToken, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: at(s, 2) } })
  }
  const ask = async (session: string) => await s.ok('POST', '/api/runs/resolve', { headers: s.person.headers, body: { kind: 'chat', sessionId: session } }) as SourceAnswer
  const deepseek = { source: key.source, label: 'DeepSeek', state: 'ready', costs: true, model: 'big-model' }
  await stop('picked', { source: WORK })
  const picked = await ask('picked')
  assert.deepEqual([picked.chosen?.source, picked.next], [WORK, deepseek])
  const moved = (await s.post(`/api/runs/${(await s.runs.latest(s.person.accountId)).find(run => run.sessionId === 'picked')?.id}/rerun`, { pick: { source: key.source } })).body.run
  assert.deepEqual([moved.choice?.source, moved.model, moved.choice?.reason], [key.source, 'big-model', 'sent_by_hand'])
  await s.set({ order: {} })
  await s.start({ sessionId: 'plain' })
  assert.equal('next' in await ask('plain'), false)
})

test('a job that ended at a limit makes its account rest for the next job, without a report', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  const { id } = await s.start()
  const [job] = await s.beat(s.laptop)
  await s.finish(s.laptop, id, job!.leaseToken, { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: at(s, 2) } })
  assert.equal((await s.run((await s.start()).id)).choice?.source, HOME)
})

test('the work of a teammate does not follow the order', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  await rest(s, WORK, at(s, 2))
  const mate = newAccount()
  const theirs = await s.pair(s.person.accountId, 'Theirs', undefined, mate)
  await s.poll(theirs, [account('claude', MARK), account('codex', null)])
  const { id } = await s.start({ startedBy: mate })
  const { choice } = await s.run(id)
  assert.deepEqual([choice?.source, choice?.order], [WORK, undefined])
})

test('a new build goes to the next account and says what was skipped, a waiting build stays, and a build that was picked stays', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  const resolve = (pick: SourcePick | null = null) => s.platform.db.tx(async tx => (await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, ['wo-1'], async () => [{ sessionId: 'wo-1', repository: REPO, pick }])).resolve({ sessionId: 'wo-1', repository: REPO, pick }))
  const build = async (n: number) => {
    const { chosen } = await resolve()
    assert.ok(chosen?.machine && chosen.account)
    const work: WorkSpec = { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'x', repository: REPO, branch: `legan/wo-${n}`, from: null, account: chosen.account, proxy: null }
    return s.start({ sessionId: `wo-${n}`, prompt: 'Build it.', machineId: chosen.machine as MachineId, work })
  }
  const waits = await build(1)
  const until = at(s, 2)
  await rest(s, WORK, until)
  const next = await build(2)
  assert.partialDeepStrictEqual(await s.run(next.id), { choice: { source: HOME, order: { skipped: [skipped(WORK, until)] } } })
  await s.settled()
  assert.partialDeepStrictEqual(await s.run(waits.id), { choice: { source: WORK } })
  assert.equal((await resolve({ source: WORK })).chosen?.source, WORK)
  const spec = (await s.beat(s.desktop)).find(({ id }) => id === next.id)
  assert.ok(spec?.work && !('byOrder' in spec.work))
  await rest(s, HOME, at(s, 1))
  assert.equal((await resolve()).chosen?.source, WORK)
})

test('each message of the person’s own conversation chooses its account anew, and waits while all rest', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => true })
  const me = s.person.accountId
  await rest(s, WORK, at(s, 2))
  assert.equal(await turns.queue(me, 'turn_1'), null)
  const [job] = await s.beat(s.desktop)
  assert.equal(job?.sessionId, 'turn_1')
  await s.finish(s.desktop, job.id, job.leaseToken)
  await rest(s, HOME, at(s, 1))
  assert.partialDeepStrictEqual(await turns.queue(me, 'turn_2'), { agent: 'claude', state: 'rests' })
  s.platform.clock.advance(2 * HOUR + 1)
  assert.deepEqual(await s.beat(s.laptop), [])
  assert.equal(await turns.queue(me, 'turn_2'), null)
  assert.equal((await s.beat(s.laptop))[0]?.sessionId, 'turn_2')
})

test('without Router the order changes nothing', async () => {
  const s = await orderBench({ router: false })
  await s.orderIs({ source: WORK }, { source: HOME })
  await rest(s, WORK, at(s, 2))
  const { id } = await s.start()
  assert.deepEqual((await s.beat(s.laptop)).map(run => run.id), [id])
})

const OLD_HUB = 'The hub on Desktop runs an older Legan that can’t take work for a chosen account yet. It updates itself when no answer is open there.'

for (const heard of ['', ', also when it heard of a message first', ', also when it says both at once']) test(`work for an account of a hub that still runs older code goes back to wait, says so, and is tried again${heard}`, async () => {
  const s = await orderBench()
  await s.join()
  await s.orderIs({ source: s.HUB, account: 'acc-1', paid: { at: PAID } })
  const { id } = await s.start({ sessionId: 'talk' })
  const other = await s.start({ sessionId: 'other', pick: { source: WORK } })
  const jobs = await s.beat(s.laptop)
  const job = jobs.find(one => one.id === id)
  const tooOld = { type: 'failed', error: OLD_HUB, reason: 'hub_outdated' }
  const first = heard ? [{ type: 'message', id: 'wait_1', state: 'taken' }] : []
  const events = [...first, tooOld].map((event, i) => ({ seq: i + 1, ...event }))
  for (const batch of heard.endsWith('at once') ? [events] : events.map(event => [event])) assert.equal((await s.report(s.laptop.token, id, job!.leaseToken, batch)).status, 200)
  const waiting = async () => { const { state, queuedCause, queuedReason } = await s.run(id); return [state, queuedCause, queuedReason] }
  const says = ['queued', 'chosen_not_ready', `${OLD_HUB} Then the work begins.`]
  assert.deepEqual(await waiting(), says)
  await s.runs.sweep()
  assert.deepEqual(await waiting(), says, 'the reason stays while it waits')
  assert.deepEqual((await s.beat(s.laptop, jobs.filter(one => one.id === other.id).map(one => one.id))), [], 'it is not tried again at once')
  s.platform.clock.advance(61_000)
  await s.beat(s.desktop)
  const again = (await s.beat(s.laptop)).find(one => one.id === id)
  assert.deepEqual([again?.id, again?.hub?.account], [id, 'acc-1'], 'it is tried again with the same account')
  assert.equal((await s.run(id)).queuedReason, null)
  await s.finish(s.laptop, id, again!.leaseToken)
  assert.equal((await s.run(id)).state, 'done')
})

for (const begun of [{ type: 'text', text: 'Begun.' }, { type: 'message', id: 'wait_1', state: 'read' }]) test(`work that had begun (${begun.type}) at a hub with older code ends and does not wait`, async () => {
  const s = await orderBench()
  await s.join()
  await s.orderIs({ source: s.HUB, account: 'acc-1', paid: { at: PAID } })
  const { id } = await s.start({ sessionId: 'talk' })
  const [job] = await s.beat(s.laptop)
  await s.report(s.laptop.token, id, job!.leaseToken, [{ seq: 1, ...begun }])
  await s.report(s.laptop.token, id, job!.leaseToken, [{ seq: 2, type: 'failed', error: OLD_HUB, reason: 'hub_outdated' }])
  const { state, error } = await s.run(id)
  assert.deepEqual([state, error], ['failed', OLD_HUB])
})
