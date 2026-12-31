import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderEntry, WorkSpec } from '../../../../shared/index.ts'
import type { MachineId, RunId } from '../../platform/index.ts'
import { DEEPSEEK, HOME, orderBench, PAID, WORK, type OrderBench } from './testing/order.ts'
import { isHeld } from '../machines/testing/locks.ts'
import { REPO } from './testing/router.ts'

const HOUR = 60 * 60_000
const at = (s: OrderBench, hours: number) => new Date(s.platform.clock.now().getTime() + hours * HOUR).toISOString()

async function rest(s: OrderBench, source: string, reached = true) {
  s.platform.clock.advance(1)
  return s.tell(source === WORK ? s.laptop : s.desktop, { more: { left: [{ agent: 'claude', window: 'five_hour', used: reached ? 100 : 3, resetsAt: at(s, 4), agoMs: 0, reached }] } })
}

const chatAt = (source: string) => ({ routes: { chat: { agent: 'claude', source, model: null } } })

async function withKey(first = HOME, set: object = {}) {
  const s = await orderBench()
  const key: OrderEntry = { source: await s.keySource(), paid: { at: PAID, rev: 1 } }
  assert.equal(await s.save({ claude: [{ source: first }, key] }, set), 'applied')
  await rest(s, first)
  return { s, key }
}

const removeDesktop = async (s: OrderBench) => assert.ok((await s.request('DELETE', `/api/machines/${s.desktop.machineId}`, { headers: s.person.headers })).ok)

const LOST = {
  'taken out of the order': (s: OrderBench) => s.save({ claude: [{ source: HOME }] }),
  'the whole order removed': (s: OrderBench) => s.save({}),
  'the key edited': (s: OrderBench) => s.tell(s.laptop, { more: { sources: [{ ...DEEPSEEK, model: 'dearer-model', rev: 2 }] } }),
}

for (const set of [true, false]) test(`waiting work leaves a key that was taken out of the order, also when its first account is gone, ${set ? 'with' : 'without'} a setting`, async () => {
  const { s, key } = await withKey(HOME, set ? chatAt(HOME) : {})
  const { id } = await s.start({ sessionId: 'talk' })
  assert.equal((await s.run(id)).choice?.source, key.source)
  assert.equal(await s.save({}, set ? chatAt(HOME) : {}), 'applied')
  await removeDesktop(s)
  const got = await s.beat(s.laptop)
  await s.settled()
  const run = await s.run(id)
  if (set) assert.deepEqual([got.length, run.state, run.choice?.source, run.queuedCause], [0, 'queued', HOME, 'source_gone'])
  else assert.deepEqual([got.length, run.state, run.choice?.source, got[0]?.model], [1, 'running', WORK, null])
})

test('waiting work leaves a key that was edited, also when its first account is gone', async () => {
  const { s } = await withKey(HOME, chatAt(HOME))
  const { id } = await s.start()
  await removeDesktop(s)
  assert.deepEqual(await LOST['the key edited'](s), [])
  await s.settled()
  assert.partialDeepStrictEqual(await s.run(id), { state: 'queued', queuedCause: 'source_gone', choice: { source: HOME } })
})

test('waiting work stays with a key that is still in the order when its first account is gone', async () => {
  const { s, key } = await withKey(HOME, chatAt(HOME))
  const { id } = await s.start()
  await removeDesktop(s)
  assert.deepEqual((await s.beat(s.laptop)).map(run => [run.id, run.model]), [[id, 'big-model']])
  assert.equal((await s.run(id)).choice?.source, key.source)
})

for (const [how, lose] of Object.entries(LOST)) {
  test(`the next message of a conversation that the order moved to a key does not go there after ${how}`, async () => {
    const { s, key } = await withKey()
    const first = await s.start({ sessionId: 'talk', message: 'The first question' })
    const [job] = await s.beat(s.laptop)
    assert.equal(job?.id, first.id)
    await s.finish(s.laptop, first.id, job.leaseToken, { type: 'done', text: 'The first answer.' })
    await lose(s)
    const answer = await s.runs.resolve(s.person.accountId, { kind: 'chat', sessionId: 'talk', pick: null }, { person: s.person.accountId })
    const next = await s.start({ sessionId: 'talk', message: 'The second question' })
    const { choice } = await s.run(next.id)
    assert.notEqual(answer.chosen?.source, key.source)
    assert.equal(choice?.source, answer.chosen?.source)
    assert.equal(choice?.reason, 'default_agent')
    for (const got of await s.beat(s.laptop)) assert.equal(got.model, null)
    assert.notEqual((await s.run(next.id)).choice?.source, key.source)
  })

  test(`a job for a key is not handed out again after ${how}`, async () => {
    const { s, key } = await withKey()
    const { id } = await s.start()
    const [job] = await s.beat(s.laptop)
    assert.equal(job?.id, id)
    s.platform.clock.advance(61_000)
    await lose(s)
    const again = await s.beat(s.laptop)
    assert.ok(again.every(run => run.model !== 'big-model' && run.model !== 'dearer-model'))
    await s.settled()
    assert.notEqual((await s.run(id)).choice?.source, key.source)
  })
}

test('a job for a key is handed out again while the key is in the order', async () => {
  const { s, key } = await withKey()
  const { id } = await s.start()
  await s.beat(s.laptop)
  s.platform.clock.advance(61_000)
  assert.deepEqual((await s.beat(s.laptop)).map(run => run.id), [id])
  assert.equal((await s.run(id)).choice?.source, key.source)
})

test('a conversation that leaves its key begins again at the account that the setting names, with its earlier messages', async () => {
  const { s } = await withKey(HOME, chatAt(HOME))
  const first = await s.start({ sessionId: 'talk', message: 'The first question' })
  const [job] = await s.beat(s.laptop)
  await s.finish(s.laptop, first.id, job!.leaseToken, { type: 'done', text: 'The first answer.' })
  await rest(s, HOME, false)
  await s.save({ claude: [{ source: HOME }] }, chatAt(HOME))
  const next = await s.start({ sessionId: 'talk', message: 'The second question' })
  const [there] = await s.beat(s.desktop)
  assert.equal(there?.id, next.id)
  assert.match(there.prompt, /The first question[^]*The first answer\.[^]*The second question/)
  assert.partialDeepStrictEqual(await s.run(next.id), { choice: { source: HOME, reason: 'your_setting', order: { skipped: [], anew: true } } })
})

test('a conversation that the order moved stays with its key while the key is in the order, and a third message too', async () => {
  const { s, key } = await withKey()
  for (const n of [1, 2, 3]) {
    const { id } = await s.start({ sessionId: 'talk' })
    const [job] = await s.beat(s.laptop)
    assert.deepEqual([job?.id, (await s.run(id)).choice?.source], [id, key.source], String(n))
    await s.finish(s.laptop, id, job!.leaseToken)
  }
  await LOST['taken out of the order'](s)
  assert.notEqual((await s.run((await s.start({ sessionId: 'talk' })).id)).choice?.source, key.source)
})

test('a key that was picked by hand is used also when no order names it, for the job and for its conversation', async () => {
  const { s, key } = await withKey()
  await LOST['the whole order removed'](s)
  for (const pick of [{ source: key.source }, null]) {
    const { id } = await s.start({ sessionId: 'talk', pick })
    const [job] = await s.beat(s.laptop)
    assert.deepEqual([job?.id, job?.model], [id, 'big-model'])
    await s.finish(s.laptop, id, job!.leaseToken)
  }
})

async function build(s: OrderBench, n = 1) {
  const session = 'wo-1'
  const { chosen } = await s.platform.db.tx(async tx => (await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, [session], async () => [{ sessionId: session, repository: REPO, pick: null }])).resolve({ sessionId: session, repository: REPO, pick: null }))
  assert.ok(chosen?.machine && chosen.account)
  const work: WorkSpec = { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: n, title: 'x', repository: REPO, branch: `legan/wo-${n}`, from: null, account: chosen.account, proxy: null }
  return s.start({ sessionId: session, prompt: 'Build it.', machineId: chosen.machine as MachineId, work })
}

for (const [how, lose] of Object.entries(LOST)) test(`a waiting build does not begin at its key after ${how}, says why, and begins when the key is back in the order`, async () => {
  const { s, key } = await withKey()
  const { id } = await build(s)
  assert.equal((await s.run(id)).choice?.source, key.source)
  await lose(s)
  assert.deepEqual(await s.beat(s.laptop), [])
  await s.settled()
  const { state, queuedCause, queuedReason } = await s.run(id)
  assert.deepEqual([state, queuedCause, queuedReason], ['queued', 'source_gone', '“DeepSeek” isn’t in your order of accounts now, or you haven’t said yes to its cost as it is now. Put it back there, and the work begins, or stop this build, then build again.'])
  await s.orderIs({ source: HOME }, how === 'the key edited' ? { ...key, paid: { at: PAID, rev: 2 } } : key)
  assert.deepEqual((await s.beat(s.laptop)).map(run => run.id), [id])
})

test('the next build of a work order does not go to the key that the order chose before', async () => {
  const { s, key } = await withKey()
  const { id } = await build(s)
  const [job] = await s.beat(s.laptop)
  assert.ok(job?.work && !('byOrder' in job.work))
  await s.finish(s.laptop, id, job.leaseToken, { type: 'failed', error: 'x', reason: 'agent_failed' })
  const kept = await build(s, 2)
  assert.equal((await s.run(kept.id)).choice?.source, key.source)
  await s.beat(s.laptop)
  const [spec] = (await s.beat(s.laptop, [kept.id]))
  assert.equal(spec, undefined)
  await s.runs.stop(s.person.accountId, kept.id)
  await s.beat(s.laptop, [])
  await LOST['the whole order removed'](s)
  const { chosen } = await s.runs.resolve(s.person.accountId, { kind: 'build', sessionId: 'wo-1', repository: REPO, pick: null }, { person: s.person.accountId })
  assert.notEqual(chosen?.source, key.source)
})

test('a build at the first account of the order, with nothing skipped, leaves its key with the order too', async () => {
  const s = await orderBench()
  await s.orderIs({ source: await s.keySource(), paid: { at: PAID, rev: 1 } })
  const { id } = await build(s)
  assert.partialDeepStrictEqual(await s.run(id), { choice: { label: 'DeepSeek' } })
  assert.equal((await s.run(id)).choice?.order, undefined)
  await LOST['the whole order removed'](s)
  assert.deepEqual(await s.beat(s.laptop), [])
  await s.settled()
  assert.equal((await s.run(id)).queuedCause, 'source_gone')
})

test('the computer that a build goes to after its key left the order is the one that is held for it', async () => {
  const { s, key } = await withKey()
  const { id } = await build(s)
  const [job] = await s.beat(s.laptop)
  await s.finish(s.laptop, id, job!.leaseToken, { type: 'failed', error: 'x', reason: 'agent_failed' })
  await rest(s, HOME, false)
  await s.save({}, { machine: s.desktop.machineId })
  const me = s.person.accountId
  const ask = { sessionId: 'wo-1', repository: REPO, pick: null }
  await s.platform.db.tx(async tx => {
    const { chosen } = await (await s.runs.holdBuilds(tx, me, me, ['wo-1'], async () => [ask])).resolve(ask)
    assert.notEqual(chosen?.source, key.source)
    assert.equal(chosen?.machine, s.desktop.machineId)
    assert.equal(await s.platform.db.tx(other => isHeld(other, 'computer', s.desktop.machineId)), true)
  })
})

for (const lost of [true, false]) test(`the answer to a build at a key ${lost ? 'waits when the key has left the order' : 'goes on there while the key is in the order'}`, async () => {
  const { s, key } = await withKey()
  const { id } = await build(s)
  const [job] = await s.beat(s.laptop)
  await s.finish(s.laptop, id, job!.leaseToken, { type: 'question', text: 'Which one?' })
  if (lost) await LOST['taken out of the order'](s)
  const answered = await s.post(`/api/runs/${id}/answer`, { text: 'The first.' })
  assert.ok(answered.body.run, JSON.stringify(answered.body))
  const next = answered.body.run
  assert.deepEqual([next.queuedCause, next.choice?.source], [lost ? 'source_gone' : null, key.source])
  assert.deepEqual((await s.beat(s.laptop)).map(run => run.id), lost ? [] : [next.id])
})

test('an order that changes while a job is being claimed counts at the claim', async () => {
  const { s, key } = await withKey()
  const { id } = await s.start()
  type Query = (text: string, values?: unknown[]) => Promise<unknown>
  const db = s.platform.db as unknown as { tx: (work: (tx: { query: Query }) => unknown) => unknown }
  const tx = db.tx.bind(db)
  let changed = 0
  db.tx = work => tx(client => work({ ...client, query: async (text, values) => {
    if (!changed && /given, kinds, quote from runs_runs where id = any/.test(text)) {
      changed++
      db.tx = tx
      assert.equal(await LOST['taken out of the order'](s), 'applied')
    }
    return client.query(text, values)
  } }))
  const got = await s.beat(s.laptop)
  assert.equal(changed, 1)
  assert.deepEqual(got, [])
  await s.settled()
  assert.notEqual((await s.run(id)).choice?.source, key.source)
})

test('an order is saved only by a page that says what it changed, so an old page can’t put a key back', async () => {
  const { s, key } = await withKey(WORK)
  const old = { claude: [{ source: WORK }, key] }
  await s.orderIs({ source: WORK })
  const again = { claude: [key, { source: WORK }] }
  assert.equal(await s.send(again, { op: 'patch' }), 'This order of accounts can’t be used. Load the page again, then try again.')
  assert.equal(await s.send(again, { op: 'patch', from: { order: old } }), 'conflict')
  assert.deepEqual((await s.stored())?.['order'], { claude: [{ source: WORK }] })
  assert.equal(await s.save(again, {}, 'patch'), 'applied')
})

const SAY_YES = 'No account in your order for Claude Code can be used now, and Legan uses no other account that costs money without your yes. Say yes to the cost again in your order, and the work begins, or send this to an account that you choose.'

async function writtenIn(s: OrderBench, id: string) {
  const rev = async () => (await s.platform.db.query<{ rev: number }>('select rev from runs_runs where id = $1', [id])).rows[0]?.rev ?? 0
  const before = await rev()
  await s.settled()
  return Number(await rev()) - Number(before)
}

async function onlyHub() {
  const s = await orderBench()
  await s.join()
  for (const on of [s.laptop, s.desktop]) {
    const one = await s.keyOf(on, 'claude')
    assert.ok((await s.request('DELETE', `/api/machines/${on.machineId}/accounts/${one.id}`, { headers: s.person.headers })).ok)
  }
  return { s, key: { source: await s.keySource(), paid: { at: PAID, rev: 1 } } satisfies OrderEntry }
}

const editKey = LOST['the key edited']

for (const pick of [null, { agent: 'claude' as const }]) test(`a hub that is the default is not used for its unnamed key when the order has no valid yes, ${pick ? 'also when only the program was picked' : 'and the work begins with a new yes'}`, async () => {
  const { s, key } = await onlyHub()
  await s.orderIs(key)
  await editKey(s)
  const { id } = await s.start({ sessionId: 'talk', pick })
  assert.deepEqual(await s.beat(s.laptop), [])
  await s.settled()
  const run = await s.run(id)
  assert.deepEqual([run.state, run.choice?.source, run.queuedCause, run.queuedReason], ['queued', null, 'agent_not_ready', SAY_YES])
  assert.equal(await writtenIn(s, id), 0)
  await s.orderIs({ source: key.source, paid: { at: PAID, rev: 2 } })
  assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), [id])
  assert.equal((await s.run(id)).choice?.source, key.source)
})

test('a conversation whose key needs a new yes does not go on at the hub that is the default', async () => {
  const { s, key } = await onlyHub()
  await s.orderIs(key)
  const first = await s.start({ sessionId: 'talk' })
  const [job] = await s.beat(s.laptop)
  await s.finish(s.laptop, first.id, job!.leaseToken)
  await editKey(s)
  const next = await s.start({ sessionId: 'talk' })
  assert.deepEqual(await s.beat(s.laptop), [])
  assert.partialDeepStrictEqual(await s.run(next.id), { state: 'queued', queuedReason: SAY_YES, choice: { source: null } })
})

test('without an order the hub that is the default works as before, and its conversation leaves it when an order is set', async () => {
  const { s, key } = await onlyHub()
  const first = await s.start({ sessionId: 'talk' })
  const [job] = await s.beat(s.laptop)
  assert.deepEqual([job?.id, (await s.run(first.id)).choice?.source], [first.id, s.HUB])
  await s.finish(s.laptop, first.id, job!.leaseToken)
  const second = await s.start({ sessionId: 'talk' })
  const [again] = await s.beat(s.laptop)
  assert.deepEqual([again?.id, (await s.run(second.id)).choice?.source], [second.id, s.HUB])
  await s.finish(s.laptop, second.id, again!.leaseToken)
  await s.orderIs(key)
  const third = await s.start({ sessionId: 'talk' })
  assert.equal((await s.run(third.id)).choice?.source, key.source)
})

test('a job at the hub that is the default is not handed out again there when an order without it was set meanwhile', async () => {
  const { s, key } = await onlyHub()
  const { id } = await s.start()
  assert.equal((await s.beat(s.laptop))[0]?.id, id)
  s.platform.clock.advance(61_000)
  await s.orderIs(key)
  await s.beat(s.laptop)
  await s.settled()
  assert.equal((await s.run(id)).choice?.source, key.source)
})

test('the hub that is set for a kind of work, or picked, is used also with an order that does not name it', async () => {
  const { s, key } = await onlyHub()
  await s.save({ claude: [key] }, chatAt(s.HUB))
  await editKey(s)
  for (const pick of [null, { source: s.HUB }]) {
    const { id } = await s.start({ pick })
    const [job] = await s.beat(s.laptop)
    assert.deepEqual([job?.id, (await s.run(id)).choice?.source], [id, s.HUB])
    await s.finish(s.laptop, id, job!.leaseToken)
  }
})

test('a default that costs nothing stays when no account of the order can be used, for the whole conversation', async () => {
  const s = await orderBench()
  await s.orderIs({ source: await s.keySource(), paid: { at: PAID, rev: 1 } })
  await editKey(s)
  await s.save({ claude: (await s.stored())?.['order']?.['claude' as never] as never }, { machine: s.laptop.machineId })
  for (const reason of ['default_agent', 'continues']) {
    const { id } = await s.start({ sessionId: 'talk' })
    const [job] = await s.beat(s.laptop)
    const { choice } = await s.run(id)
    assert.deepEqual([job?.id, choice?.source, choice?.reason], [id, WORK, reason])
    await s.finish(s.laptop, id, job!.leaseToken)
  }
})

test('a build is not started at the hub that is the default when the order has no valid yes', async () => {
  const { s, key } = await onlyHub()
  await s.orderIs(key)
  await editKey(s)
  const { chosen, refused } = await s.runs.resolve(s.person.accountId, { kind: 'build', sessionId: 'wo-1', repository: REPO, pick: null }, { person: s.person.accountId })
  assert.equal(chosen, null)
  assert.match(refused?.text ?? '', /^No account in your order for Claude Code can be used now.* or choose an account, then build again\.$/)
})

test('waiting work leaves an account of the hub when another account of that hub takes its place in the order', async () => {
  const s = await orderBench()
  await s.join()
  await s.orderIs({ source: HOME }, { source: s.HUB, account: 'acc-1', paid: { at: PAID } })
  await rest(s, HOME)
  const { id } = await build(s)
  assert.equal((await s.run(id)).choice?.source, s.HUB)
  await s.orderIs({ source: HOME }, { source: s.HUB, account: 'acc-2' })
  assert.deepEqual(await s.beat(s.laptop), [])
  await s.settled()
  assert.equal((await s.run(id)).queuedCause, 'source_gone')
})

test('work that begins again at the default account is written once, not at every look', async () => {
  const { s } = await withKey()
  const first = await s.start({ sessionId: 'talk' })
  const [job] = await s.beat(s.laptop)
  await s.finish(s.laptop, first.id, job!.leaseToken)
  const { id } = await s.start({ sessionId: 'talk' })
  await s.save({}, { machine: s.laptop.machineId })
  await s.settled()
  assert.equal((await s.run(id)).choice?.source, WORK)
  assert.equal(await writtenIn(s, id), 0)
})

test('a conversation that waits at the account the order brought it to leaves it when that one is taken out of the order', async () => {
  const s = await orderBench()
  await s.orderIs({ source: WORK }, { source: HOME })
  await rest(s, WORK)
  const first = await s.start({ sessionId: 'talk' })
  const [job] = await s.beat(s.desktop)
  await s.finish(s.desktop, first.id, job!.leaseToken)
  await rest(s, HOME)
  const { id } = await s.start({ sessionId: 'talk' })
  await s.settled()
  assert.partialDeepStrictEqual(await s.run(id), { queuedCause: 'plan_limit', choice: { source: HOME } })
  await s.orderIs({ source: WORK })
  assert.deepEqual(await rest(s, HOME, false), [])
  await s.settled()
  assert.partialDeepStrictEqual(await s.run(id), { state: 'queued', choice: { source: WORK } })
})

test('a message of the person’s own conversation ends at a hub with older code and does not wait', async () => {
  const s = await orderBench()
  await s.join()
  await s.orderIs({ source: s.HUB, account: 'acc-1', paid: { at: PAID } })
  let ended = 0
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async () => { ended++; return true } })
  assert.equal(await turns.queue(s.person.accountId, 'turn_1'), null)
  const [job] = await s.beat(s.laptop)
  assert.equal(job?.hub?.account, 'acc-1')
  await s.report(s.laptop.token, job.id, job.leaseToken, [{ seq: 1, type: 'failed', error: 'The hub is older.', reason: 'hub_outdated' }])
  const { rows } = await s.platform.db.query<{ state: string }>('select state from runs_runs where id = $1', [job.id])
  assert.deepEqual([rows[0]?.state, ended], ['failed', 1])
})

test('a picked computer is no picked account: its default that costs money waits for the yes, and the person can pick the account', async () => {
  const { s, key } = await onlyHub()
  const pick = { agent: 'claude', machine: s.laptop.machineId } as const
  const before = await s.start({ sessionId: 'talk', pick })
  const [job] = await s.beat(s.laptop)
  assert.deepEqual([job?.id, (await s.run(before.id)).choice?.source], [before.id, s.HUB])
  await s.finish(s.laptop, before.id, job!.leaseToken)
  await s.orderIs(key)
  await editKey(s)
  const waits = 'The account for Claude Code on “Laptop” costs money, and your order of accounts has no yes to it that counts now. Say yes to the cost in your order, and the work begins, or send this to an account that you choose.'
  const again = await s.start({ sessionId: 'talk', pick })
  const other = await s.start({ sessionId: 'other', pick })
  assert.deepEqual(await s.beat(s.laptop), [])
  await s.settled()
  for (const { id } of [again, other]) assert.partialDeepStrictEqual(await s.run(id), { state: 'queued', queuedReason: waits, choice: { source: null } })
  await s.runs.rerun(s.person.accountId, other.id as RunId, { startedBy: s.person.accountId, pick: { source: s.HUB, pickedAccount: true } })
  assert.deepEqual((await s.beat(s.laptop)).map(one => one.id), [other.id])
})
