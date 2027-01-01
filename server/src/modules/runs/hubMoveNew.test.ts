import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hub, HubAccount } from '../../../../shared/index.ts'
import type { StartInput } from './index.ts'
import { can } from '../../platform/agents/agentList.ts'
import { testSignIn } from '../identity/index.ts'
import { key, moveBench, report } from './testing/hubMove.ts'
import { WORK, WORK_LABEL } from './testing/order.ts'
import { account } from './testing/router.ts'

const FREE = key('old-1', 'Local model', 'local')
const NEW = key('new-1', 'DeepSeek')
const BEFORE: Record<string, HubAccount[]> = { free: [FREE], 'a key': [key('old-1', 'Qwen')], 'free, then a key': [FREE, key('old-9', 'Qwen')], unknown: [] }
const YES = ['agent', 'pair', 'none'] as const
type Bench = Awaited<ReturnType<typeof moveBench>>
const disconnect = async (s: Bench, on: Bench['laptop']) => s.ask('DELETE', `/machines/${on.machineId}/accounts/${(await s.keyOf(on, 'claude')).id}`)
const bare = async (more: Parameters<typeof moveBench>[0]) => {
  const s = await moveBench(more)
  for (const on of [s.laptop, s.desktop]) await disconnect(s, on)
  return s
}
type Yes = (typeof YES)[number]

const lines = async (s: Bench) => (await s.plan())?.from?.missing.map(({ reason, account: id, pair, to, by }) => [reason, id, pair, to?.account, by])
const now = async (s: Bench) => s.ask('POST', `/hub-plan/${await s.planId()}/now`)
const said = (yes: Yes, pair: string, to: string) => (yes === 'none' ? {} : { [yes === 'agent' ? 'claude' : pair]: { to, paid: true } })
const sayYes = async (s: Bench, hub: string, from: string, accounts: object) => s.ask('PUT', '/hub-plan', { plan: await s.planId(), hub, from, computers: [s.laptop.machineId], accounts })

async function begins(s: Bench, name: string, pick?: StartInput['pick']) {
  const run = await s.start({ documentId: name, ...(pick && { pick }) })
  const given = await s.go(3)
  const { state, queuedCause } = await s.run(run.id)
  const spec = given.find(one => one.spec.id === run.id)?.spec
  return { run, spec, on: spec?.hub?.name ?? null, waits: [state, queuedCause] }
}

const LINE = [['costs', null, 'claude', 'new-1', ['new']]]
const WAITS = ['queued', 'agent_not_ready']

async function moved(before: string, when: 'move' | 'late' | 'stay', yes: Yes) {
  const asks = !(before === 'a key' || yes === 'agent')
  const s = await bare({ desktopHas: before === 'unknown' ? [FREE] : [...BEFORE[before]!], studioHas: when === 'move' ? [NEW] : when === 'stay' ? [key('new-1', 'Local', 'local')] : [] })
  s.on.desktop.report = report([...BEFORE[before]!])
  await s.go(1)
  if (when === 'stay') {
    const mini = await s.pair(s.person.accountId, 'Mini')
    await s.move({ computers: [s.laptop.machineId, mini.machineId] })
    await s.go(5)
    assert.equal((await begins(s, 'doc-on-the-way')).on, 'Studio')
    s.on.desktop.report = report([key('old-8', 'Key')])
    await s.go(3)
    await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
    if (yes !== 'none') await sayYes(s, s.desktop.machineId, s.studio.machineId, said(yes, 'new-1', 'old-8'))
    await s.go(6)
    const { on, waits } = await begins(s, 'doc-new')
    assert.deepEqual([await lines(s), on], [asks ? [['costs', null, 'claude', 'old-8', ['new']]] : [], asks ? null : 'Desktop'])
    if (asks) assert.deepEqual(waits, WAITS)
    return
  }
  await s.move(when === 'move' ? { accounts: said(yes, 'old-1', 'new-1') } : {})
  if (when === 'move' && asks) {
    await s.go(6)
    assert.deepEqual([await lines(s), (await s.plan())?.computers.map(({ state }) => state)], [LINE, ['joining']], 'nobody changes over before the answer')
  }
  await now(s)
  await s.go(6)
  if (when === 'late') {
    assert.ok((await s.plan())?.from?.endedAt)
    assert.deepEqual(await lines(s), [], 'nothing on the new hub serves it, and no work waits')
    s.on.studio.report = report([NEW])
    await s.go(2)
    if (yes !== 'none') await sayYes(s, s.studio.machineId, s.desktop.machineId, said(yes, 'old-1', 'new-1'))
    await s.go(2)
  }
  const { run, on, waits } = await begins(s, 'doc-new')
  assert.deepEqual([await lines(s), on], [asks ? LINE : [], asks ? null : 'Studio'])
  if (!asks) return
  assert.deepEqual(waits, WAITS)
  await sayYes(s, s.studio.machineId, s.desktop.machineId, { claude: { to: 'new-1', paid: true } })
  const given = await s.go(5)
  assert.deepEqual([await lines(s), given.map(({ spec }) => [spec.id, spec.hub?.name])], [[], [[run.id, 'Studio']]], 'the yes lets the waiting work begin')
}

for (const when of ['move', 'stay', 'late'] as const) for (const before of Object.keys(BEFORE))
  test(`${when}: work with nothing set begins to cost only with a yes for it (at the old hub: ${before})`, async () => {
    if (before === 'a key') await moved(before, when, 'none')
    else await Promise.all(YES.map(yes => moved(before, when, yes)))
  })

const at = (agent: 'claude' | 'codex', id: string, kind: HubAccount['kind']): HubAccount => ({ ...key(id, kind, kind), form: agent === 'claude' ? 'anthropic' : 'responses' })
const HUBS: [string, HubAccount['kind'][], HubAccount['kind'][], string | null][] = [
  ['a free one, then a free one and a key after it', ['local'], ['local', 'key'], 'new-1'],
  ['the same free one', ['local'], ['local'], null],
  ['the same key', ['key'], ['key'], null],
  ['the same free one and key', ['local', 'key'], ['local', 'key'], 'new-1'],
  ['the same key and free one', ['key', 'local'], ['key', 'local'], 'new-0'],
  ['two keys, then one', ['key', 'key'], ['key'], null],
  ['one key, then two', ['key'], ['key', 'key'], null],
  ['nothing, then a key', [], ['key'], 'new-0'],
]
for (const agent of ['claude', 'codex'] as const) for (const [name, was, is, asks] of HUBS) test(`the move ${asks ? 'asks' : 'doesn’t ask'} about a setting of ${agent}: ${name}`, async () => {
  const other = agent === 'claude' ? 'codex' : 'claude'
  const s = await moveBench({ desktopHas: [at(other, 'old-other', 'local'), ...was.map((kind, n) => at(agent, `old-${n}`, kind))], studioHas: [at(other, 'new-other', 'local'), ...is.map((kind, n) => at(agent, `new-${n}`, kind))] })
  const [from, to] = [s.desktop, s.studio].map(({ machineId }) => `${agent}/hub/${machineId}`)
  for (const model of [null, 'qwen']) {
    await s.set({ routes: { document: { agent, source: from, model } } })
    await s.move()
    await s.go(1)
    assert.deepEqual((await s.plan())?.from?.missing.map(({ reason, agent: of, to: it }) => [reason, of, it?.account]), asks ? [['costs', agent, asks]] : [], `model ${model}`)
  }
  await s.go(6)
  assert.equal(await s.documentSource(), asks ? from : to)
})

const every = (agent: string, source: string) => Object.fromEntries(['chat', 'document', 'message', 'thread', 'factory_chat', 'build'].map(kind => [kind, { agent, source, model: null }]))
const elsewhere = every('claude', WORK)
const nowhere = (agent: string) => `${agent}/mark/${'e'.repeat(64)}`
const signedIn = [account('claude', WORK.split('/')[2]!, { label: WORK_LABEL })]

for (const [name, bench, prepare, asks] of [
  ['the program is the default one', bare, async () => {}, true],
  ['every kind of work names another account', bare, s => s.set({ routes: elsewhere }), false],
  ['every kind of work names another account, and the program has worked through the old hub', bare, async s => {
    const run = await s.start({ documentId: 'doc-old', pick: { source: s.DESK } })
    const [spec] = await s.beat('laptop')
    await s.ends('laptop', run.id, spec!.leaseToken)
    await s.set({ routes: elsewhere })
  }, false],
  ['one kind of work names no account', bare, s => s.set({ routes: { ...elsewhere, chat: { agent: 'claude', source: null, model: null } } }), true],
  ['each computer has an account of its own', more => moveBench({ ...more, laptop: signedIn }), async () => {}, false],
  ['each computer has an account of its own that is signed out now, and work waits for that', moveBench, async () => {}, false],
  ['the computer’s own account is disconnected in Legan', moveBench, s => disconnect(s, s.laptop), true],
] as [string, typeof moveBench, (s: Bench) => Promise<unknown>, boolean][]) test(`the move ${asks ? 'asks' : 'doesn’t ask'} about new work: ${name}`, async () => {
  const s = await bench({ desktopHas: [FREE], studioHas: [NEW] })
  await prepare(s)
  await s.go(1)
  await s.move()
  await s.go(6)
  assert.deepEqual(await lines(s), asks ? LINE : [])
  assert.deepEqual((await s.plan())?.computers.map(({ state }) => state), [asks ? 'joining' : 'joined'])
  if (asks) await now(s)
  await s.go(6)
  await done(s)
  await s.machines.sweep()
  assert.deepEqual((await asksAt(s, s.studio.machineId))?.map(({ agent }) => agent) ?? [], asks ? ['claude'] : [], 'the hub’s page asks when the move does')
})

test('a computer in the move that has no account of its own, or never told, is enough to ask; one that is left out or paused isn’t', async () => {
  for (const mini of ['in the move', 'not chosen', 'paused'] as const) {
    const s = await moveBench({ laptop: signedIn, desktopHas: [FREE], studioHas: [NEW] })
    const { machineId } = await s.pair(s.person.accountId, 'Mini')
    if (mini === 'paused') await s.ask('PUT', `/machines/${machineId}/paused`, { paused: true })
    await s.go(1)
    const page = async () => (await s.ask('GET', `/machines/${s.studio.machineId}/hub/plan?from=${s.desktop.machineId}`) as { from: { missing: { by: string[] }[] } }).from.missing.map(({ by }) => by)
    assert.deepEqual(await page(), mini === 'paused' ? [] : [['new']], 'the page before the move counts every computer that would come along')
    await s.move({ computers: [s.laptop.machineId, ...(mini === 'not chosen' ? [] : [machineId])] })
    await s.go(4)
    assert.deepEqual(await lines(s), mini === 'in the move' ? LINE : [], mini)
  }
})

test('the question stays when the old hub is used again, and work that chooses the hub itself never waits for it', async () => {
  const s = await bare({ desktopHas: [FREE], studioHas: [NEW] })
  await s.mini()
  await s.move()
  await s.go(2)
  await now(s)
  await s.go(6)
  assert.deepEqual([!!(await s.plan())?.from?.endedAt, await lines(s)], [true, LINE])
  s.on.desktop.report = report([FREE])
  await s.go(1)
  await s.set({ routes: { chat: { agent: 'claude', source: s.DESK, model: null } } })
  await s.go(2)
  assert.equal((await begins(s, 'doc-mini')).on, 'Desktop', 'Mini still uses the old hub, which costs nothing')
  const there = await begins(s, 'doc-laptop', { agent: 'claude', machine: s.laptop.machineId })
  assert.deepEqual([await lines(s), there.on, there.waits], [LINE, null, WAITS])
  assert.match((await s.run(there.run.id)).queuedReason ?? '', /“the hub on Studio” can cost money for each use\. Answer the question about that in Router, or connect your own Claude Code account there, and the work begins/)
  const picked = await s.start({ documentId: 'doc-picked', pick: { source: s.STUDIO } })
  assert.deepEqual((await s.go(2)).map(({ spec }) => [spec.id, spec.hub?.name]), [[picked.id, 'Studio']])
})

test('a line about an account that is missing holds up only the job that names it, never new work', async () => {
  const s = await bare({ desktopHas: [FREE], studioHas: [key('new-1', 'Local', 'local')] })
  s.sleeps('desktop')
  const named = await s.start({ documentId: 'doc-named', pick: { source: s.DESK, account: 'old-1' } as StartInput['pick'] })
  await s.move()
  await now(s)
  await s.go(6)
  assert.deepEqual([await lines(s), (await begins(s, 'doc-new')).on, (await s.run(named.id)).state], [[['absent', 'old-1', 'old-1', undefined, ['waiting']]], 'Studio', 'queued'])
})

test('a computer that used the new hub before the move goes on with new work while the question is open', async () => {
  const s = await bare({ desktopHas: [FREE], studioHas: [NEW] })
  const mini = await s.mini()
  await s.ask('PUT', `/machines/${mini.machineId}/hub`, { hub: s.studio.machineId })
  await s.go(3)
  await s.move({ computers: [s.laptop.machineId, mini.machineId] })
  await now(s)
  await s.go(6)
  const [there, moving] = [await begins(s, 'doc-mini', { agent: 'claude', machine: mini.machineId }), await begins(s, 'doc-laptop', { agent: 'claude', machine: s.laptop.machineId })]
  assert.deepEqual([await lines(s), there.on, moving.waits], [LINE, 'Studio', WAITS])
})

const asksAt = async (s: Bench, hub: string) => {
  const { records } = await s.records.snapshot(s.person.accountId, s.person.accountId)
  return (records.find(({ collection, id, deleted }) => collection === 'hubs' && id === hub && !deleted)?.data as Hub | undefined)?.asks
}
const ASK = [{ agent: 'claude', accounts: [{ account: 'new-1', label: 'DeepSeek' }], work: ['chat', 'document', 'message'] }]
const done = async (s: Bench) => s.ask('DELETE', `/hub-plan/${await s.planId()}`)
const costs = async (s: Bench, hub: string, body: object) => (await s.request('PUT', `/api/machines/${hub}/hub/costs`, { headers: s.person.headers, body })).status

async function waitingAt(more: Parameters<typeof moveBench>[0] = {}) {
  const s = await bare({ desktopHas: [FREE], studioHas: [NEW], ...more })
  await s.move()
  await now(s)
  await s.go(6)
  return { s, waiting: await begins(s, 'doc-new') }
}

const ENDS: [string, (s: Bench) => Promise<unknown>][] = [
  ['“Done”', done],
  ['30 days', async s => { for (const _ of [1, 2]) { s.platform.clock.advance(16 * 24 * 60 * 60_000); await s.go(1); await s.ask('GET', `/machines/${s.studio.machineId}/hub/accounts`) } }],
  ['a new choice of the same hub', async s => s.ask('PUT', '/hub-plan', { hub: s.studio.machineId, computers: [] })],
  ['the same hub chosen again on the computer', async s => { await done(s); await s.ask('PUT', `/machines/${s.laptop.machineId}/hub`, { hub: s.studio.machineId }) }],
  ['the computer taken off that hub and joined again', async s => { await done(s); await s.ask('DELETE', `/machines/${s.laptop.machineId}/hub`); await s.go(2); await s.ask('PUT', `/machines/${s.laptop.machineId}/hub`, { hub: s.studio.machineId }) }],
]
for (const [name, ends] of ENDS) for (const answered of [false, true]) test(`the question ${answered ? 'is over once it was answered' : 'stays open'} when the move is gone after: ${name}`, async () => {
  const { s, waiting } = await waitingAt()
  assert.deepEqual([waiting.waits, await asksAt(s, s.studio.machineId)], [WAITS, ASK])
  if (answered) await sayYes(s, s.studio.machineId, s.desktop.machineId, { claude: { to: 'new-1', paid: true } })
  const plan = await s.planId()
  await ends(s)
  const given = await s.go(4)
  assert.notEqual(await s.planId(), plan)
  assert.deepEqual([await asksAt(s, s.studio.machineId), given.map(({ spec }) => [spec.id, spec.hub?.name])], answered ? [undefined, [[waiting.run.id, 'Studio']]] : [ASK, []])
  if (answered) return
  assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-9', paid: true }), 409)
  assert.deepEqual(await s.go(2), [])
  for (const _ of [1, 2]) assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', paid: true }), 204)
  assert.deepEqual([await asksAt(s, s.studio.machineId), (await s.go(3)).map(({ spec }) => [spec.id, spec.hub?.name])], [undefined, [[waiting.run.id, 'Studio']]])
})

test('the hub’s page answers the question of a move that is still there, and only its owner can', async () => {
  const { s, waiting } = await waitingAt()
  assert.deepEqual(await lines(s), LINE)
  const other = await s.request('PUT', `/api/machines/${s.studio.machineId}/hub/costs`, { headers: (await testSignIn(s.app, s.platform)).headers, body: { agent: 'claude', to: 'new-1', paid: true } })
  assert.equal(other.status, 404)
  assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', paid: true }), 204)
  assert.deepEqual([await lines(s), await asksAt(s, s.studio.machineId), (await s.go(3)).map(({ spec }) => spec.id)], [[], undefined, [waiting.run.id]])
})

test('while every computer that moved has an account of its own, the page asks nothing, and it asks when one of them has none any more', async () => {
  const s = await moveBench({ laptop: signedIn, desktopHas: [FREE], studioHas: [NEW] })
  await disconnect(s, s.desktop)
  await s.move()
  await s.go(6)
  assert.deepEqual([await lines(s), await asksAt(s, s.studio.machineId)], [[], undefined])
  const { run, spec, on } = await begins(s, 'doc-own')
  assert.deepEqual([spec?.id, on], [run.id, null], 'new work runs on the laptop’s own account')
  await s.machines.sweep()
  assert.equal(await asksAt(s, s.studio.machineId), undefined)
  await s.ends('laptop', run.id, spec!.leaseToken)
  await disconnect(s, s.laptop)
  assert.equal((await begins(s, 'doc-later')).on, null)
  await s.machines.sweep()
  assert.deepEqual(await asksAt(s, s.studio.machineId), ASK)
  assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', paid: true }), 204)
  assert.deepEqual([(await s.go(3)).map(({ spec: one }) => one.hub?.name), await asksAt(s, s.studio.machineId)], [['Studio'], undefined])
})

test('a computer without an account of its own that used the new hub before the move is no reason to ask', async () => {
  const s = await moveBench({ laptop: signedIn, desktopHas: [FREE], studioHas: [NEW] })
  const mini = await s.mini()
  await s.ask('PUT', `/machines/${mini.machineId}/hub`, { hub: s.studio.machineId })
  await s.go(3)
  await s.move()
  await now(s)
  await s.go(6)
  await done(s)
  await s.machines.sweep()
  assert.equal(await asksAt(s, s.studio.machineId), undefined)
})

test('a computer without an account of its own that joins later makes the page ask, and with every kind of work set elsewhere only a job that waits does', async () => {
  const s = await moveBench({ laptop: signedIn, desktopHas: [FREE], studioHas: [NEW] })
  await disconnect(s, s.desktop)
  const { machineId } = await s.mini()
  await s.move()
  await now(s)
  await s.go(6)
  await done(s)
  const asks = async () => { await s.machines.sweep(); return (await asksAt(s, s.studio.machineId))?.map(({ work }) => work) }
  assert.equal(await asks(), undefined)
  await s.ask('PUT', `/machines/${machineId}/hub`, { hub: s.studio.machineId })
  await s.go(3)
  assert.deepEqual(await asks(), [['chat', 'document', 'message']])
  await s.set({ routes: elsewhere })
  assert.equal(await asks(), undefined)
  const { run, on } = await begins(s, 'doc-mini', { agent: 'claude', machine: machineId })
  assert.deepEqual([on, await asks()], [null, [['document']]])
  await s.ask('POST', `/runs/${run.id}/stop`)
  assert.equal(await asks(), undefined)
})

test('a yes to two accounts still counts for the second when the first is removed before “Done”', async () => {
  const other = key('new-2', 'Qwen')
  const { s, waiting } = await waitingAt({ studioHas: [NEW, other] })
  assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', also: ['new-2'], paid: true }), 204)
  assert.deepEqual((await s.go(3)).map(({ spec }) => spec.id), [waiting.run.id])
  s.on.studio.report = report([other])
  await s.go(4)
  await s.machines.sweep()
  assert.deepEqual([await lines(s), await asksAt(s, s.studio.machineId)], [[], undefined])
  assert.equal((await begins(s, 'doc-second', { agent: 'claude', machine: s.laptop.machineId })).on, 'Studio')
  s.on.studio.report = report([other, key('new-3', 'Kimi')])
  await s.go(2)
  assert.deepEqual((await lines(s))?.map(([reason]) => reason), ['costs'], 'an account that the yes didn’t name asks again')
})

const working = async (s: Bench) => (await asksAt(s, s.studio.machineId))?.map(({ work }) => work)
const unset = { agent: 'claude', source: null, model: null }

test('the page shows the question while a kind of work goes there by itself or a job waits for it, and names that work', async () => {
  for (const how of ['routes', 'order'] as const) {
    const { s, waiting } = await waitingAt()
    await done(s)
    await s.set({ routes: { document: { agent: 'claude', source: nowhere('claude'), model: null } } })
    await s.ask('POST', `/runs/${waiting.run.id}/stop`)
    await s.machines.sweep()
    assert.deepEqual(await working(s), [['chat', 'message']])
    const { run } = await begins(s, 'doc-there', { agent: 'claude', machine: s.laptop.machineId })
    await s.set(how === 'routes' ? { routes: elsewhere } : { order: { claude: [{ source: WORK }] } })
    await s.machines.sweep()
    assert.deepEqual([await working(s), await s.go(3)], [[['document']], []], how)
    await s.ask('POST', `/runs/${run.id}/stop`)
    await s.machines.sweep()
    assert.equal(await working(s), undefined, how)
  }
})

for (const ordered of [false, true]) test(`a build that names only a computer isn’t sent to a question, and the account that its text names lets it begin (${ordered ? 'with' : 'without'} an order)`, async () => {
  const { s } = await waitingAt()
  await done(s)
  if (ordered) await s.set({ order: { claude: [{ source: WORK }] } })
  const build = (pick: object) => s.start({ kind: 'build', documentId: null, sessionId: 'ses-build', pick } as unknown as Parameters<Bench['start']>[0])
  for (const answered of ordered ? [false, true] : [false]) {
    if (answered) assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', paid: true }), 204)
    await assert.rejects(build({ agent: 'claude', machine: s.laptop.machineId }), ({ message }: Error) => {
      assert.match(message, ordered ? /accounts of “the hub on Studio” may cost money\. .+ choose an account, then build again\.$/ : /Choose “the hub on Studio” or another account, then build again\.$/)
      assert.doesNotMatch(message, /[Aa]nswer the question|the work begins/)
      return true
    })
  }
  assert.ok((await build({ source: s.STUDIO, account: 'new-1', pickedAccount: true, machine: s.laptop.machineId })).id)
})

test('with an order that doesn’t name the hub, a yes on the page changes nothing for a document that names only a computer, and its text says so from the start', async () => {
  const { s, waiting } = await waitingAt()
  await done(s)
  await s.ask('POST', `/runs/${waiting.run.id}/stop`)
  await s.set({ order: { claude: [{ source: WORK }] } })
  const { run } = await begins(s, 'doc-there', { agent: 'claude', machine: s.laptop.machineId })
  const reason = async () => (await s.run(run.id)).queuedReason
  const first = await reason()
  assert.match(first ?? '', /This work names none of them\. To start it, send this to an account that you choose\.$/)
  assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', paid: true }), 204)
  assert.deepEqual([await s.go(3), await reason()], [[], first])
  const sent = await begins(s, 'doc-sent', { source: s.STUDIO, account: 'new-1', pickedAccount: true, machine: s.laptop.machineId })
  assert.equal(sent.on, 'Studio')
})

const HUB_AGENTS = (['claude', 'codex'] as const).filter(agent => can(agent, 'hub'))
for (const agent of HUB_AGENTS) for (const usual of ['claude', 'codex'] as const) for (const how of ['routes', 'order'] as const) for (const answered of [false, true])
  test(`a set and undone ${how === 'routes' ? 'setting for every kind of work' : 'order'} ${answered ? 'changes nothing about a yes' : 'is no yes'} (${agent}, default ${usual})`, async () => {
    const s = await moveBench({ laptop: (['claude', 'codex'] as const).map(one => account(one, 'd'.repeat(64), { label: WORK_LABEL })), desktopHas: [at(agent, 'old-1', 'local')], studioHas: [at(agent, 'new-1', 'key')] })
    const { source: own } = await s.keyOf(s.laptop, agent)
    for (const on of [s.laptop, s.desktop]) for (const program of ['claude', 'codex'] as const) await s.ask('DELETE', `/machines/${on.machineId}/accounts/${(await s.keyOf(on, program)).id}`)
    await s.set({ agent: usual })
    await s.move()
    await s.go(2)
    if ((await s.plan())?.from?.endedAt === null) await now(s)
    await s.go(6)
    await done(s)
    if (answered) assert.equal(await costs(s, s.studio.machineId, { agent, to: 'new-1', paid: true }), 204)
    const changes = how === 'routes' ? { routes: every(agent, nowhere(agent)) } : { order: { [agent]: [{ source: own }] } }
    for (const [step, settings] of [['set', changes], ['undone', {}]] as const) {
      await s.set({ agent: usual, routes: {}, order: {}, ...settings })
      assert.deepEqual(await s.stored(), { agent: usual, models: {}, routes: {}, order: {}, ...settings }, 'Legan took the setting')
      await s.machines.sweep()
      for (const pick of [null, { agent }, { agent, machine: s.laptop.machineId }]) {
        const free = pick !== null && (step === 'undone' || 'machine' in pick)
        if (answered && !free) continue
        const { run, spec, on } = await begins(s, `doc-${step}-${pick ? Object.keys(pick).length : 0}`, pick as Parameters<typeof begins>[2])
        const says = `${step}, ${JSON.stringify(Object.keys(pick ?? {}))}`
        const outside = how === 'order' && step === 'set'
        assert.equal(on, answered && !outside ? 'Studio' : null, says)
        if (free && outside) assert.match((await s.run(run.id)).queuedReason ?? '', /^Your order of accounts for .+ decides which accounts of “the hub on Studio” may cost money\. .+ send this to an account that you choose\.$/, says)
        if (free && !answered) {
          await s.machines.sweep()
          if (!outside) assert.match((await s.run(run.id)).queuedReason ?? '', /can cost money for each use/)
          assert.ok((await asksAt(s, s.studio.machineId))?.some(ask => ask.agent === agent), `the page shows it: ${says}`)
        }
        if (spec) await s.ends('laptop', run.id, spec.leaseToken)
        else await s.ask('POST', `/runs/${run.id}/stop`)
      }
    }
  })

test('the question is there for work that a person sends only later, when every kind of work named an account at the move', async () => {
  const s = await bare({ desktopHas: [FREE], studioHas: [NEW] })
  await s.set({ routes: every('claude', nowhere('claude')) })
  await s.move()
  await s.go(6)
  assert.deepEqual([(await s.plan())?.computers.map(({ state }) => state), await lines(s), await working(s)], [['joined'], [], undefined], 'the move asks nothing and goes on')
  const { on, waits } = await begins(s, 'doc-there', { agent: 'claude', machine: s.laptop.machineId })
  await s.machines.sweep()
  assert.deepEqual([on, waits, await working(s)], [null, WAITS, [['document']]])
})

test('a computer that used the new hub before the move, leaves it and comes back is asked about too', async () => {
  for (const how of ['a move', 'a press'] as const) {
    const s = await bare({ desktopHas: [FREE], studioHas: [NEW] })
    const mini = await s.mini()
    const to = async (hub: string) => { await s.ask('PUT', `/machines/${mini.machineId}/hub`, { hub }); await s.go(3) }
    const there = async (name: string) => (await begins(s, name, { agent: 'claude', machine: mini.machineId })).on
    await to(s.studio.machineId)
    await s.move()
    await now(s)
    await s.go(6)
    await done(s)
    assert.equal(await there('doc-before'), 'Studio')
    s.on.desktop.report = report([FREE])
    await s.go(2)
    await to(s.desktop.machineId)
    await s.ask('PUT', `/machines/${s.laptop.machineId}/hub`, { hub: s.desktop.machineId })
    await s.go(3)
    assert.equal(await asksAt(s, s.studio.machineId), undefined, 'nobody whom the question holds uses Studio')
    if (how === 'a press') await to(s.studio.machineId)
    else {
      await s.move({ computers: [mini.machineId] })
      await s.go(2)
      await now(s)
      await s.go(5)
    }
    assert.equal(await there('doc-back'), null, how)
  }
})

test('while only computers that used the hub before the move use it, the page shows no question', async () => {
  const s = await bare({ desktopHas: [FREE], studioHas: [NEW] })
  const mini = await s.mini()
  await s.ask('PUT', `/machines/${mini.machineId}/hub`, { hub: s.studio.machineId })
  await s.go(3)
  await s.move()
  await now(s)
  await s.go(6)
  await done(s)
  assert.deepEqual(await asksAt(s, s.studio.machineId), ASK)
  await s.ask('DELETE', `/machines/${s.laptop.machineId}/hub`)
  await s.go(2)
  assert.equal(await asksAt(s, s.studio.machineId), undefined)
})

test('a move that was taken back before any computer changed over leaves no question', async () => {
  const s = await bare({ desktopHas: [FREE], studioHas: [NEW] })
  await s.move()
  await s.go(3)
  assert.deepEqual([await lines(s), (await s.plan())?.computers.map(({ state }) => state)], [LINE, ['joining']])
  await done(s)
  await s.go(2)
  await s.ask('PUT', `/machines/${s.laptop.machineId}/hub`, { hub: s.studio.machineId })
  await s.go(3)
  assert.equal((await begins(s, 'doc-new')).on, 'Studio')
})

test('while the hub’s computer sleeps, waiting work says that it needs that hub too', async () => {
  const { s, waiting } = await waitingAt()
  s.sleeps('studio')
  await s.go(2)
  await s.settled()
  assert.match((await s.run(waiting.run.id)).queuedReason ?? '', /Answer the question about that in Router.+ That hub doesn’t answer now, so with it the work also waits until its computer is awake and the hub is on\.$/)
})

test('bot conversations and the Factory’s work count only while the person has them', async () => {
  const { s, waiting } = await waitingAt()
  await done(s)
  await s.ask('POST', `/runs/${waiting.run.id}/stop`)
  const { thread: _, factory_chat: __, build: ___, ...shown } = elsewhere
  await s.set({ routes: shown })
  const { bot } = s.platform.config
  Object.assign(bot, { thread: 'list', accounts: new Set([s.person.accountId]) })
  await s.machines.sweep()
  assert.deepEqual(await working(s), [['thread']])
  await s.records.mutate<string>(s.person.accountId, 'browser', [{ mutationId: 'factory-on', collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: true } } } } }])
  await s.machines.sweep()
  assert.deepEqual(await working(s), [['build', 'factory_chat', 'thread']])
  await s.set({ routes: { ...elsewhere, thread: unset } })
  await s.machines.sweep()
  assert.deepEqual(await working(s), [['thread']])
  Object.assign(bot, { accounts: new Set() })
  await s.machines.sweep()
  assert.equal(await working(s), undefined)
})

for (const where of ['the move', 'the hub’s page']) test(`with two accounts that cost, the question names both, and only a yes for both answers it, in ${where}`, async () => {
  const { s, waiting } = await waitingAt({ studioHas: [NEW, key('new-2', 'Kimi'), key('new-3', 'Local', 'local')] })
  const also = { account: 'new-2', label: 'Kimi' }
  assert.deepEqual((await s.plan())?.from?.missing.map(({ to, also: more }) => [to?.account, more]), [['new-1', [also]]])
  assert.deepEqual((await asksAt(s, s.studio.machineId))?.map(({ accounts }) => accounts), [[...ASK[0]!.accounts, also]])
  await sayYes(s, s.studio.machineId, s.desktop.machineId, { claude: { to: 'new-1', paid: true } })
  await s.go(3)
  assert.equal((await lines(s))?.length, 1, 'a yes for the first alone is no yes')
  assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', paid: true }), 409)
  if (where === 'the move') await sayYes(s, s.studio.machineId, s.desktop.machineId, { claude: { to: 'new-1', also: ['new-2'], paid: true } })
  else assert.equal(await costs(s, s.studio.machineId, { agent: 'claude', to: 'new-1', also: ['new-2'], paid: true }), 204)
  assert.deepEqual([await lines(s), await asksAt(s, s.studio.machineId), (await s.go(3)).map(({ spec }) => spec.id)], [[], undefined, [waiting.run.id]])
})

test('while nothing on the hub costs, new work goes on and nothing is asked; with a key again the question is back', async () => {
  const { s, waiting } = await waitingAt()
  await done(s)
  s.on.studio.report = report([key('new-2', 'Local', 'local')])
  assert.deepEqual([(await s.go(3)).map(({ spec }) => [spec.id, spec.hub?.name]), await asksAt(s, s.studio.machineId)], [[[waiting.run.id, 'Studio']], undefined])
  s.on.laptop.running = []
  s.on.studio.report = report([NEW])
  await s.go(1)
  assert.deepEqual([(await begins(s, 'doc-more')).waits, await asksAt(s, s.studio.machineId)], [WAITS, ASK])
})

test('a new move takes the question over: work that never had a yes doesn’t start at the next hub either', async () => {
  const { s } = await waitingAt()
  await done(s)
  s.on.desktop.report = report([key('old-8', 'Key')])
  await s.go(1)
  const before = await s.ask('GET', `/machines/${s.desktop.machineId}/hub/plan?from=${s.studio.machineId}`) as { from: { missing: { by: string[]; to: { account: string } }[] } }
  assert.deepEqual(before.from.missing.map(({ by, to }) => [by, to.account]), [[['new'], 'old-8']], 'the page before the move already says it')
  await s.move({ hub: s.desktop.machineId, from: s.studio.machineId })
  await s.go(3)
  const open = [['costs', null, 'claude', 'old-8', ['new']]]
  assert.deepEqual(await lines(s), open, 'Studio costs too, but this work never had its yes')
  await now(s)
  await s.go(6)
  assert.deepEqual([await lines(s), (await begins(s, 'doc-there')).waits, (await asksAt(s, s.desktop.machineId))?.map(({ accounts }) => accounts.map(one => one.account))], [open, WAITS, [['old-8']]])
})

for (const removed of [false, true]) test(`a hub’s computer that is ${removed ? 'removed and then ' : ''}connected again brings its question along`, async () => {
  const { s } = await waitingAt()
  await done(s)
  if (removed) await s.ask('DELETE', `/machines/${s.studio.machineId}`)
  const { code } = await s.machines.createPairingCode(s.person.accountId, s.person.accountId)
  const paired = await (await s.request('POST', '/api/runner/pair', { body: { code, name: 'Studio', os: 'Linux', previousToken: s.on.studio.paired.token } })).json() as Bench['laptop']
  assert.notEqual(paired.machineId, s.studio.machineId)
  s.on.studio.paired = paired
  await s.go(2)
  await s.ask('PUT', `/machines/${s.laptop.machineId}/hub`, { hub: paired.machineId })
  await s.go(3)
  assert.deepEqual([await asksAt(s, paired.machineId), (await begins(s, 'doc-again')).waits], [ASK, WAITS])
})

for (const desktop of ['asleep', 'awake'] as const) test(`“Stay” while a computer is already at the new hub: its waiting work waits there until it is back, with the old hub ${desktop}`, async () => {
  const s = await bare({ desktopHas: [FREE], studioHas: [NEW] })
  const mini = await s.mini()
  s.on.mini!.asleep = true
  if (desktop === 'asleep') s.sleeps('desktop')
  await s.move({ computers: [s.laptop.machineId, mini.machineId] })
  await s.go(2)
  await now(s)
  await s.go(6)
  const pick = { agent: 'claude', machine: s.laptop.machineId } as const
  const { run, waits } = await begins(s, 'doc-new', pick)
  assert.deepEqual([(await s.plan())?.from?.endedAt, waits], [null, WAITS])
  await s.ask('DELETE', `/hub-plan/${await s.planId()}`)
  const given = await s.go(6)
  assert.deepEqual(given.map(({ spec }) => [spec.id, spec.hub?.name]), desktop === 'awake' ? [[run.id, 'Desktop']] : [])
  if (desktop === 'awake') return
  delete s.on.desktop.asleep
  assert.deepEqual((await s.go(8)).map(({ spec }) => [spec.id, spec.hub?.name]), [[run.id, 'Desktop']])
})

test('the question is about one hub: work of a computer that has left it for another hub with a key begins there', async () => {
  const { s, waiting } = await waitingAt()
  await done(s)
  s.on.desktop.report = report([key('old-8', 'Key')])
  await s.go(1)
  await s.ask('PUT', `/machines/${s.laptop.machineId}/hub`, { hub: s.desktop.machineId })
  assert.deepEqual([(await s.go(5)).map(({ spec }) => [spec.id, spec.hub?.name]), await asksAt(s, s.studio.machineId)], [[[waiting.run.id, 'Desktop']], undefined])
})
