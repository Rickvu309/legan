import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderEntry } from '../../../../shared/index.ts'
import { HUB_ACCOUNT_FROM } from '../machines/testing/install.ts'
import { bench, signIn, sourceOf, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const KEY = { id: 'src-one', agent: 'claude', name: 'DeepSeek', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const PAID = '2026-12-01T00:00:00.000Z'
const CLAUDE = sourceOf('claude')

let n = 0
async function orderIs(s: Bench, claude: OrderEntry[], more: object = {}) {
  const before = (await s.records.get(s.me, 'settings', 'computer'))?.data?.['order'] ?? null
  const [answer] = await s.records.mutate(s.me, 'browser', [{ mutationId: `order-${++n}`, op: 'patch', collection: 'settings', id: 'computer', data: { order: { claude }, ...more }, from: { order: before } }])
  assert.equal(answer?.status, 'applied', JSON.stringify(answer))
}

async function withKey(on: object = {}) {
  const s = await bench({ on })
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(s.desk, { version: HUB_ACCOUNT_FROM, sources: [KEY] })
  const source = String((await s.records.list(s.me, 'aiSources'))[0]?.data?.['source'])
  await orderIs(s, [{ source, paid: { at: PAID, rev: 1 } }])
  return { s, source }
}

async function withHub() {
  const s = await bench({ accounts: [signIn('codex')] })
  const source = await s.hub('Studio', ['key', 'local'])
  await s.poll(s.desk, { version: HUB_ACCOUNT_FROM })
  return { s, source, local: 'a1', paid: 'a0' }
}

test('a sub-agent at the key that the order brought the chat to waits when the key leaves the order, before it is taken and after', async () => {
  const { s, source } = await withKey()
  const main = await s.main({ pick: null })
  assert.equal((await s.run(main.id)).choice?.source, source)
  const sub = await s.started(main.id)
  assert.equal((await s.run(sub.run)).choice?.source, source)
  await orderIs(s, [])
  assert.deepEqual((await s.poll(s.desk, { running: [main.id] })).filter(one => one.id === sub.run), [])
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  const waits = await s.run(sub.run)
  assert.deepEqual([waits.state, waits.choice?.source, waits.queuedReason?.startsWith('“DeepSeek” isn’t in your order of accounts now')], ['queued', source, true])
  await orderIs(s, [{ source, paid: { at: PAID, rev: 1 } }])
  assert.equal((await s.works(sub.run)).id, sub.run)
})

test('a model that the person named with an own address goes along to the sub-agent and to its next message', async () => {
  const { s, source } = await withKey()
  const main = await s.main({ pick: null, message: 'Let a sub-agent do this with small-model on DeepSeek.' })
  const sub = await s.started(main.id, { pick: { source, model: 'small-model' } })
  const job = await s.works(sub.run)
  assert.deepEqual([(await s.run(sub.run)).choice?.source, job.model], [source, 'small-model'])
  await s.done(job)
  const next = await s.started(main.id, { to: sub.session })
  assert.deepEqual([(await s.run(next.run)).choice?.source, (await s.works(next.run)).model], [source, 'small-model'])
})

test('the next message to a sub-agent does not go on at a key that left the order', async () => {
  const { s, source } = await withKey()
  const main = await s.main({ pick: null })
  const sub = await s.started(main.id)
  await s.done(await s.works(sub.run))
  const stays = await s.started(main.id, { to: sub.session })
  assert.equal((await s.run(stays.run)).choice?.source, source)
  await s.done(await s.works(stays.run))
  await orderIs(s, [])
  assert.equal((await s.run((await s.started(main.id, { to: sub.session })).run)).choice?.source, CLAUDE)
})

test('a sub-agent uses the account of the hub that its chat runs on, never another one of that hub', async () => {
  const { s, source, local, paid } = await withHub()
  await orderIs(s, [{ source, account: local }])
  const main = await s.main({ pick: null })
  assert.equal(main.hub?.account, local)
  for (const pick of [undefined, { agent: 'claude' as const }, { source }]) {
    const spec = await s.works((await s.started(main.id, { ...(pick && { pick }) })).run)
    assert.equal(spec.hub?.account, local, JSON.stringify(pick))
    await s.done(spec)
  }
  await orderIs(s, [{ source, account: paid, paid: { at: PAID } }])
  assert.equal((await s.refused(main.id)).reason, 'costs')
})

test('a key that the person picked for the chat serves its sub-agents without a yes in the order', async () => {
  const { s, source } = await withKey()
  await orderIs(s, [{ source: CLAUDE }])
  const main = await s.main({ pick: { source, pickedAccount: true } })
  const sub = await s.started(main.id, { pick: { source } })
  assert.equal((await s.works(sub.run)).id, sub.run)
  assert.equal((await s.run(sub.run)).choice?.source, source)
})

test('an agent can’t choose an account that costs money, also when the person said yes to it in the order', async () => {
  const { s, source } = await withKey()
  const main = await s.main({ pick: { agent: 'codex' } })
  for (const pick of [undefined, { agent: 'claude' as const }, { source }]) assert.equal((await s.refused(main.id, { ...(pick && { pick }) })).reason, 'costs', JSON.stringify(pick))
})

test('a free account that the agent chose waits when it costs money by the time the work begins', async () => {
  const s = await bench({ accounts: [signIn('codex'), signIn('claude')] })
  await orderIs(s, [{ source: CLAUDE }])
  const main = await s.main({ pick: { agent: 'codex' } })
  const sub = await s.started(main.id, { pick: { agent: 'claude' } })
  const dearer = [signIn('codex'), signIn('claude', { address: { host: 'ai.example.net', custom: false } })]
  assert.deepEqual((await s.poll(s.desk, { version: HUB_ACCOUNT_FROM, accounts: dearer, running: [main.id] })).map(one => one.id), [])
  await s.runs.sweep()
  assert.deepEqual([(await s.run(sub.run)).state, (await s.run(sub.run)).queuedReason?.includes('your order of accounts')], ['queued', true])
})

test('a key that is the default for sub-agents was picked by the person, so it needs no place in the order', async () => {
  const { s, source } = await withKey()
  await orderIs(s, [{ source: CLAUDE }], { subagents: { on: true, source } })
  const sub = await s.started((await s.main({ pick: { agent: 'codex' } })).id)
  assert.equal((await s.works(sub.run)).id, sub.run)
  assert.equal((await s.run(sub.run)).choice?.source, source)
})

test('a hub that is the default for sub-agents is used as before, also when the chat runs on one account of it', async () => {
  const { s, source, local } = await withHub()
  await orderIs(s, [{ source, account: local }], { subagents: { on: true, source } })
  const main = await s.main({ pick: null })
  assert.equal(main.hub?.account, local)
  const spec = await s.works((await s.started(main.id)).run)
  assert.deepEqual([(await s.run(spec.id)).choice?.source, spec.hub?.account], [source, undefined])
})

test('an account that is off for sub-agents stays off when the order moves work to it', async () => {
  const s = await bench()
  const mark = '7'.repeat(64)
  const other = `claude/mark/${mark}`
  const main = await s.main({ pick: { agent: 'codex' } })
  const second = await s.pair('Second')
  await s.poll(second, { accounts: [signIn('claude', { mark, fingerprint: mark, label: 'o•••@claude.com' })] })
  const order = [{ source: CLAUDE }, { source: other }]
  await orderIs(s, order, { machine: s.desk.machineId, subagents: { on: true, not: [other] } })
  s.platform.clock.advance(1)
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
  await s.poll(s.desk, { version: HUB_ACCOUNT_FROM, running: [main.id], left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt, agoMs: 0, reached: true }] })
  assert.equal((await s.runs.resolve(s.me, { kind: 'chat' }, { person: s.me })).chosen?.source, other)
  assert.equal((await s.refused(main.id)).reason, 'only_named')
  await orderIs(s, order, { subagents: { on: true } })
  assert.equal((await s.run((await s.started(main.id)).run)).choice?.source, other)
})

test('the list of accounts for a sub-agent says the same about money as the start', async () => {
  const s = await bench({ accounts: [signIn('codex', { address: { host: 'ai.example.net', custom: false } }), signIn('claude')] })
  await s.hub('Studio', ['key'])
  const own = (await s.runs.choices(s.me, s.me, false)).filter(({ id }) => id === s.desk.machineId).flatMap(one => one.agents).filter(one => one.source !== null)
  assert.deepEqual(own.map(one => [one.agent, one.kind, one.costs]).toSorted(), [['claude', 'account', false], ['claude', 'hub', true], ['codex', 'account', true], ['grok', 'account', true]])
})

for (const [name, named] of [
  ['an account of the hub, that account', true],
  ['another computer, that computer and its default, which is still no pick of an account', false],
] as const) test(`a waiting wake-up that the person sent away keeps, when a result replaces it: ${name}`, async () => {
  const { s, source, local } = await withHub()
  const f = await family(s, 2)
  await s.done(f.main)
  await s.report(f.specs[0]!, [{ type: 'failed', error: 'No' }])
  await s.drain()
  const [wake] = await f.wakes()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { accounts: [signIn('claude')] })
  await s.runs.rerun(s.me, wake!.id, { startedBy: s.me, pick: named ? { source, account: local, pickedAccount: true } : { agent: 'claude', machine: laptop.machineId } })
  const moved = (await f.wakes()).at(-1)!
  for (let i = 0; i < 40; i++) {
    s.platform.clock.advance(5000)
    await s.poll(s.desk, { version: HUB_ACCOUNT_FROM, agents: [], running: [f.specs[1]!.id] })
    await s.runs.sweep()
    await s.drain()
  }
  await s.report(f.specs[1]!, [{ type: 'done', text: 'Two.' }])
  await s.drain()
  const next = (await f.wakes()).at(-1)!
  assert.notEqual(next.id, moved.id)
  const { source: at, only, account, picked } = next
  assert.deepEqual({ source: at, only, account, picked }, named ? { source, only: null, account: local, picked: { source, account: local } } : { source: CLAUDE, only: laptop.machineId, account: null, picked: null })
})

test('a sub-agent that goes on by itself after a restart stays at its account of the hub, and at a key that the order brought', async () => {
  const hub = await withHub()
  const key = await withKey()
  await orderIs(hub.s, [{ source: hub.source, account: hub.local }])
  for (const [s, source, account] of [[hub.s, hub.source, hub.local], [key.s, key.source, null]] as const) {
    const main = await s.main({ pick: null })
    const sub = await s.started(main.id)
    await s.report(await s.works(sub.run), [{ type: 'failed', error: 'Raw words', reason: 'runner_restarted' }])
    await s.drain()
    const next = [...(await s.runs.chats.newest(s.platform.db, s.me, [sub.session])).values()][0]!
    assert.notEqual(next.runId, sub.run)
    const asked = await s.runs.chats.asker(s.platform.db, s.me, next.runId)
    assert.deepEqual([asked?.source, asked?.account, asked?.mark], [source, account, (await s.runs.chats.asker(s.platform.db, s.me, sub.run))?.mark])
    assert.equal((await s.works(next.runId)).id, next.runId)
  }
})
