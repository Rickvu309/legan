import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createApp, migrate, Secret, type Module } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Change, type MutationResult, type Snapshot, type WorkspaceHandle } from './index.ts'

const platform = await testPlatform()
await migrate(platform.db, [identity, workspace])
const probe: { ws?: WorkspaceHandle } = {}
const probeModule: Module = {
  name: 'probe',
  migrations: new URL('./migrations/', import.meta.url),
  start(_platform, use) {
    probe.ws = use(workspace)
    for (const collection of ['computers', 'agentAccounts', 'aiSources']) probe.ws.policy(collection, { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    probe.ws.policy('agentRuns', { owner: 'runs', reads: 'sources', serverOwned: true })
    probe.ws.policy('agentSessions', { owner: 'runs', reads: 'sources', serverOwnedFields: ['runs'] })
    probe.ws.policy('settings', { owner: 'runs', reads: 'owner' })
    probe.ws.policy('workAttempts', { owner: 'factory', reads: 'sources', serverOwned: true })
    return {}
  },
}
const app = createApp([identity, workspace, probeModule], platform)
platform.config.edgeSecret = new Secret('test-key')
after(() => platform.close())

type Person = Awaited<ReturnType<typeof testSignIn>>
const NEW = 'claude,codex,madeup'
const said = (agents?: string): Record<string, string> => (agents === undefined ? {} : { 'x-legan-agents': agents })
const OWNERS: Record<string, string> = { agentRuns: 'runs', agentSessions: 'runs', settings: 'runs', workAttempts: 'factory' }
let made = 0

async function write(who: Person, collection: string, id: string, data: Record<string, unknown> | null): Promise<number> {
  const owner = OWNERS[collection] ?? 'machines'
  const at = { mutationId: `${owner}:${++made}`, collection, id }
  const [result] = await probe.ws!.mutate(who.accountId, `server:${owner}`, [data ? { ...at, op: 'put', ...(owner === 'machines' && { person: who.accountId }), data } : { ...at, op: 'delete' }])
  assert.ok(result?.status === 'applied')
  return result.seq
}

const load = (who: Person, agents?: string, tag = '', query = '', copy?: string) => app.request('/api/sync/snapshot' + query, { headers: { ...who.headers, ...said(agents), ...(copy !== undefined && { 'x-legan-copy-agents': copy }), ...(tag && { 'if-none-match': tag }) } })

async function snapshot(who: Person, agents?: string) {
  const response = await load(who, agents)
  assert.equal(response.status, 200)
  return { ...((await response.json()) as Snapshot), tag: response.headers.get('etag') ?? '' }
}

async function stream(who: Person, afterSeq: number, agents?: string, more = async () => {}, until = 0) {
  const query = agents === undefined ? '' : `&agents=${encodeURIComponent(agents)}`
  const response = await app.request(`/api/sync/stream?after=${afterSeq}${query}`, { headers: who.headers })
  assert.equal(response.status, 200)
  const body = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  const read = async (done: () => boolean) => {
    while (!done()) {
      const part = await body.read()
      assert.ok(!part.done, 'the stream ended early')
      text += part.value
    }
  }
  const changes = () => text.split('\n\n').filter(block => block.includes('event: change\n')).slice(0, text.endsWith('\n\n') ? undefined : -1).map(block => {
    const change = JSON.parse(block.split('\ndata: ')[1]!) as Change
    assert.equal(block.split('\n')[0], `id: ${change.seq}`)
    return change
  })
  try {
    await read(() => /event: ready\ndata: .*\n\n/.test(text))
    const ready = JSON.parse(/event: ready\ndata: (.*)\n\n/.exec(text)![1]!) as { seq: number }
    await more()
    await read(() => changes().length >= until)
    return { changes: changes(), ready: ready.seq }
  } finally {
    await body.cancel()
  }
}

const COMPUTER = { name: 'Desk', agents: [{ id: 'claude', state: 'ready' }, { id: 'madeup', state: 'ready' }] }
const agentIds = (data: Record<string, unknown> | null | undefined) => ((data?.['agents'] ?? []) as { id: string }[]).map(agent => agent.id)

async function furnished() {
  const who = await testSignIn(app, platform)
  const first = await write(who, 'computers', 'desk', COMPUTER)
  await write(who, 'agentAccounts', 'known', { agent: 'codex', machine: 'desk' })
  await write(who, 'agentAccounts', 'other', { agent: 'madeup', machine: 'desk' })
  await write(who, 'aiSources', 'address', { agent: 'claude', machine: 'desk' })
  const last = await write(who, 'aiSources', 'elsewhere', { agent: 'madeup', machine: 'desk' })
  return { who, first, last }
}

test('an old page loads no agent it does not know, and a page that names it loads it', async () => {
  const { who, last } = await furnished()
  for (const agents of [undefined, 'claude,codex', '', '!!']) {
    const old = await snapshot(who, agents)
    assert.equal(old.seq, last)
    assert.deepEqual(old.records.map(record => record.id), ['known', 'address', 'desk'])
    assert.deepEqual(old.records.at(-1)?.data, { ...COMPUTER, agents: COMPUTER.agents.slice(0, 1) })
  }
  const all = await snapshot(who, NEW)
  assert.deepEqual(all.records.map(record => record.id), ['known', 'other', 'address', 'elsewhere', 'desk'])
  assert.deepEqual(all.records.at(-1)?.data, COMPUTER)
})

test('the live stream leaves out the same agents and still counts every change', async () => {
  const { who, first, last } = await furnished()
  const old = await stream(who, 0)
  assert.equal(old.ready, last)
  assert.deepEqual(old.changes.map(change => change.seq), [first, first + 1, first + 2, first + 3, last])
  assert.deepEqual(old.changes.map(change => [change.id, change.op, change.deleted, change.data === null]), [
    ['desk', 'put', false, false],
    ['known', 'put', false, false],
    ['other', 'delete', true, true],
    ['address', 'put', false, false],
    ['elsewhere', 'delete', true, true],
  ])
  assert.deepEqual(agentIds(old.changes[0]?.data), ['claude'])
  assert.ok(!JSON.stringify(old.changes).includes('madeup'))

  const all = await stream(who, 0, NEW)
  assert.equal(all.ready, last)
  assert.deepEqual(all.changes.map(change => change.op), ['put', 'put', 'put', 'put', 'put'])
  assert.deepEqual(agentIds(all.changes[0]?.data), ['claude', 'madeup'])
})

test('a change that holds only an unknown agent moves an open page on, and the next one follows', async () => {
  const { who, last } = await furnished()
  let hidden = 0
  let next = 0
  const old = await stream(who, last, undefined, async () => {
    hidden = await write(who, 'agentAccounts', 'third', { agent: 'madeup', machine: 'desk' })
    next = await write(who, 'agentAccounts', 'known', { agent: 'codex', machine: 'desk', plan: 'Plus' })
  }, 2)
  assert.deepEqual(old.changes.map(change => [change.seq, change.id, change.deleted]), [[hidden, 'third', true], [next, 'known', false]])
  const again = await stream(who, hidden)
  assert.deepEqual(again.changes.map(change => change.seq), [next])
})

test('an account that is taken away is taken away on every page', async () => {
  const { who, last } = await furnished()
  const gone = await write(who, 'agentAccounts', 'other', null)
  for (const agents of [undefined, NEW]) {
    const { changes } = await stream(who, last, agents)
    assert.deepEqual(changes.map(change => [change.seq, change.id, change.op, change.data]), [[gone, 'other', 'delete', null]])
  }
})

test('a page that newly knows an agent gets a fresh copy', async () => {
  const { who, last } = await furnished()
  const old = await snapshot(who)
  const all = await snapshot(who, NEW)
  assert.notEqual(old.tag, all.tag)
  assert.equal((await load(who, NEW, old.tag)).status, 200)
  assert.equal((await load(who, undefined, all.tag)).status, 200)
  for (const tag of ['*', `W/"${last}"`, `"${last}"`]) assert.equal((await load(who, NEW, tag)).status, 200)
  assert.equal((await load(who, NEW, '', `?after=${last}`)).status, 200)
  assert.equal((await load(who, NEW, all.tag)).status, 304)
  assert.equal((await load(who, 'madeup,codex,claude,codex', all.tag)).status, 304)
})

test('a copy that followed the live changes is still good for a page that names the same agents', async () => {
  const { who, last } = await furnished()
  const loaded = await snapshot(who, NEW)
  const next = await write(who, 'agentAccounts', 'other', { agent: 'madeup', machine: 'desk', plan: 'Plus' })
  assert.equal((await load(who, NEW, loaded.tag, '', NEW)).status, 200)
  for (const copy of [NEW, 'madeup, codex,claude,codex']) {
    for (const tag of ['*', `W/"${next}"`]) assert.equal((await load(who, NEW, tag, '', copy)).status, 304)
    const same = await load(who, NEW, '', `?after=${next}`, copy)
    assert.equal(same.status, 304)
    assert.equal(same.headers.get('etag'), (await snapshot(who, NEW)).tag)
  }
  assert.equal((await load(who, NEW, `W/"${last}"`, '', NEW)).status, 200)
  assert.equal((await load(who, NEW, '', `?after=${last}`, NEW)).status, 200)
})

test('a copy made with another list, or with none, is loaded once more', async () => {
  const { who, last } = await furnished()
  for (const copy of [undefined, '', '!!', 'claude,codex', 'claude,codex,other', `${NEW},other`]) {
    assert.equal((await load(who, NEW, `W/"${last}"`, '', copy)).status, 200)
    assert.equal((await load(who, NEW, '', `?after=${last}`, copy)).status, 200)
  }
  for (const copy of ['', NEW]) assert.equal((await load(who, undefined, '', `?after=${last}`, copy)).status, 200)
})

test('an old page keeps its short answer when nothing changed', async () => {
  const { who } = await furnished()
  const old = await snapshot(who)
  for (const agents of [undefined, '', '!!']) assert.equal((await load(who, agents, old.tag)).status, 304)
  for (const [collection, id] of [['agentAccounts', 'other'], ['aiSources', 'elsewhere']] as const) await write(who, collection, id, null)
  const last = await write(who, 'computers', 'desk', { ...COMPUTER, agents: COMPUTER.agents.slice(0, 1) })
  for (const agents of [undefined, '', '!!']) {
    for (const tag of ['*', `W/"${last}"`]) assert.equal((await load(who, agents, tag)).status, 304)
    assert.equal((await load(who, agents, '', `?after=${last}`)).status, 304)
  }
})

const RUN = { agent: 'madeup', model: 'one', requestedModel: 'one', choice: { kind: 'chat', source: 'madeup/mark/x', reason: 'default_agent' }, machine: 'desk', requestedMachine: 'desk', session: 'talk', state: 'running', text: 'So far' }
const LEFT_OUT = { machine: null, requestedMachine: 'desk', session: 'talk', state: 'running', text: 'So far' }
const SETTINGS = { agent: 'madeup', models: { claude: 'opus', madeup: 'one' }, machine: 'desk', routes: { chat: { agent: 'madeup', source: null, model: 'one' }, message: { agent: 'codex', source: null, model: null } } }
const COMPUTER_SETTING = { ...SETTINGS, enabled: { claude: true, madeup: false }, agents: { claude: { version: '1.0.0', state: 'ready' }, madeup: { version: '1.0.0', state: 'ready' } } }
const COMPUTER_SHOWN = { agent: 'claude', models: { claude: 'opus' }, machine: 'desk', routes: { message: SETTINGS.routes.message }, enabled: { claude: true }, agents: { claude: COMPUTER_SETTING.agents.claude } }
const BUILD = { agent: 'madeup', model: 'one', at: '2026-12-29T00:00:00.000Z' }
const VIEW = { value: { tip: true, runWith: { agent: 'madeup', model: 'one' } } }
const TARGET = { machine: 'desk', account: 'other', agent: 'madeup', model: 'one' }

const PLACES: [string, string, Record<string, unknown>, Record<string, unknown>][] = [
  ['agentRuns', 'run', RUN, LEFT_OUT],
  ['agentSessions', 'talk', { title: 'Talk', agent: 'madeup', model: 'one', runs: [{ id: 'first', agent: 'codex', model: 'usual' }, { id: 'last', agent: 'madeup', model: 'one', state: 'done' }] }, { title: 'Talk', runs: [{ id: 'first', agent: 'codex', model: 'usual' }, { id: 'last', state: 'done' }] }],
  ['settings', 'computer', SETTINGS, { models: { claude: 'opus' }, machine: 'desk', routes: { message: SETTINGS.routes.message } }],
  ['issues', 'one', { title: 'One', build: BUILD }, { title: 'One' }],
  ['storeValues', 'workView', VIEW, { value: { tip: true } }],
  ['storeValues', 'computer', { value: COMPUTER_SETTING }, { value: COMPUTER_SHOWN }],
  ['workAttempts', 'attempt', { n: 1, target: TARGET }, { n: 1, target: { machine: 'desk', account: 'other' } }],
]

async function save(who: Person, agents: string | undefined, mutation: Record<string, unknown>) {
  const response = await app.request('/api/sync/mutations', { method: 'POST', headers: { ...who.headers, ...said(agents), 'content-type': 'application/json' }, body: JSON.stringify({ mutations: [{ mutationId: `page-${++made}`, ...mutation }] }) })
  assert.equal(response.status, 200)
  const { results: [result] } = (await response.json()) as { results: MutationResult[] }
  assert.ok(result)
  return result
}

async function keep(who: Person, collection: string, id: string, data: Record<string, unknown>): Promise<number> {
  if (collection !== 'issues' && collection !== 'storeValues') return write(who, collection, id, data)
  const result = await save(who, NEW, { op: 'put', collection, id, data })
  assert.ok(result.status === 'applied')
  return result.seq
}

for (const [collection, id, stored, shown] of PLACES) {
  test(`an old page gets ${collection}/${id} without the agent it does not know, in its copy and live`, async () => {
    const who = await testSignIn(app, platform)
    const seq = await keep(who, collection, id, stored)
    const of = (records: readonly { id: string; data: unknown }[]) => records.filter(record => record.id === id).map(({ data }) => data)
    const all = of((await snapshot(who, NEW)).records)
    assert.partialDeepStrictEqual(all, [stored])
    assert.partialDeepStrictEqual(of((await snapshot(who)).records), [shown])
    assert.partialDeepStrictEqual(of((await stream(who, seq - 1)).changes), [shown])
    assert.deepEqual(of((await stream(who, seq - 1, NEW)).changes), all)
    for (const old of [await snapshot(who), await stream(who, seq - 1)]) assert.ok(!JSON.stringify(old).includes('madeup'))
  })
}

for (const [collection, id, data] of [['computers', 'desk', COMPUTER], ['agentAccounts', 'other', { agent: 'madeup', machine: 'desk' }], ['aiSources', 'address', { agent: 'madeup', machine: 'desk' }], ...PLACES, ['settings', 'computer', { models: { madeup: 'one' } }], ['settings', 'computer', { routes: SETTINGS.routes }], ...['agents', 'enabled', 'models', 'routes'].map(field => ['storeValues', 'computer', { value: { agent: 'claude', [field]: COMPUTER_SETTING[field as 'agents'] } }] as const)] as const) {
  test(`an old page that kept a copy with an agent it does not know in ${collection}/${id} (${Object.keys('value' in data ? data.value as object : data).join(', ')}) gets a fresh one`, async () => {
    const who = await testSignIn(app, platform)
    const last = await keep(who, collection, id, data)
    for (const tag of [`W/"${last}"`, '*']) assert.equal((await load(who, undefined, tag)).status, 200)
    assert.equal((await load(who, undefined, '', `?after=${last}`)).status, 200)
    const { tag } = await snapshot(who)
    assert.equal((await load(who, undefined, tag)).status, 304)
  })
}

test('an old page that kept a conversation’s first agent gets a fresh copy after its waiting work moved to an agent the page knows', async () => {
  const who = await testSignIn(app, platform)
  const conversation = { title: 'Talk', agent: 'madeup', model: 'one' }
  const run = { ...RUN, state: 'queued', text: '' }
  await write(who, 'agentSessions', 'talk', { ...conversation, runs: [{ id: 'run', agent: 'madeup' }] })
  await write(who, 'agentRuns', 'run', run)
  await write(who, 'agentSessions', 'talk', { ...conversation, runs: [{ id: 'run', agent: 'claude' }] })
  const last = await write(who, 'agentRuns', 'run', { ...run, agent: 'claude', choice: { ...run.choice, source: null } })
  for (const tag of [`W/"${last}"`, '*']) assert.equal((await load(who, undefined, tag)).status, 200)
  assert.equal((await load(who, undefined, '', `?after=${last}`)).status, 200)
  const fresh = await snapshot(who)
  assert.ok(!JSON.stringify(fresh).includes('madeup'))
  assert.equal((await load(who, undefined, fresh.tag)).status, 304)
})

async function edited(place: typeof PLACES[number], change: Record<string, unknown>, agents?: string) {
  const [collection, id, stored] = place
  const who = await testSignIn(app, platform)
  await keep(who, collection, id, stored)
  const result = await save(who, agents, { collection, id, ...change })
  const now = (await snapshot(who, NEW)).records.find(record => record.id === id)?.data
  return { result, now }
}

type Place = typeof PLACES[number]
const [, talk, settings, issue, view, computer] = PLACES as [Place, Place, Place, Place, Place, Place]

test('what an old page saves keeps the agent it was not shown, and its answer does not name it', async () => {
  const model = await edited(settings, { op: 'patch', data: { models: { claude: 'sonnet' } } })
  assert.deepEqual(model.now, { ...SETTINGS, models: { claude: 'sonnet', madeup: 'one' } })
  const routes = await edited(settings, { op: 'patch', data: { routes: { thread: SETTINGS.routes.message } }, from: { routes: { message: SETTINGS.routes.message } } })
  assert.deepEqual(routes.now?.['routes'], { chat: SETTINGS.routes.chat, thread: SETTINGS.routes.message })
  const whole = await edited(settings, { op: 'put', data: { models: {}, machine: 'laptop' } })
  assert.deepEqual(whole.now, { agent: 'madeup', models: { madeup: 'one' }, machine: 'laptop', routes: { chat: SETTINGS.routes.chat } })
  const cleared = await edited(settings, { op: 'patch', data: { models: null, routes: null } })
  assert.deepEqual(cleared.now, { ...SETTINGS, models: { madeup: 'one' }, routes: { chat: SETTINGS.routes.chat } })
  const title = await edited(issue, { op: 'put', data: { title: 'Two' } })
  assert.partialDeepStrictEqual(title.now, { title: 'Two', build: BUILD })
  const tip = await edited(view, { op: 'put', data: { value: { tip: false } } })
  assert.deepEqual(tip.now, { value: { ...VIEW.value, tip: false } })
  for (const { result } of [model, routes, whole, cleared, title, tip]) {
    assert.equal(result.status, 'applied')
    assert.ok(!JSON.stringify(result).includes('madeup'))
  }
})

test('an old page that saves its computer settings keeps the default agent it was not shown', async () => {
  for (const value of [{ ...COMPUTER_SHOWN, machine: 'laptop' }, { ...COMPUTER_SHOWN, agent: 'claude', enabled: { claude: true, codex: true }, machine: 'laptop' }]) {
    const { result, now } = await edited(computer, { op: 'put', data: { value } })
    assert.deepEqual(now, { value: { ...COMPUTER_SETTING, enabled: { ...COMPUTER_SETTING.enabled, ...value.enabled }, machine: 'laptop' } })
    assert.ok(result.status === 'applied' && !JSON.stringify(result).includes('madeup'))
    assert.equal((result.record.data as { value: { agent: string } }).value.agent, 'claude')
  }
  for (const change of [{ op: 'patch', data: { agent: 'claude', machine: 'laptop' } }, { op: 'put', data: { agent: 'claude', models: { claude: 'opus' }, machine: 'laptop', routes: { message: SETTINGS.routes.message } } }]) {
    assert.deepEqual((await edited(settings, change)).now, { ...SETTINGS, machine: 'laptop' })
  }
  assert.deepEqual((await edited(computer, { op: 'put', data: { value: { ...COMPUTER_SHOWN, agent: 'codex' } } })).now, { value: { ...COMPUTER_SETTING, agent: 'codex' } })
  assert.deepEqual((await edited(computer, { op: 'put', data: { value: { ...COMPUTER_SETTING, agent: 'claude' } } }, NEW)).now, { value: { ...COMPUTER_SETTING, agent: 'claude' } })
})

test('a page without a default it can be shown is told of none', async () => {
  const who = await testSignIn(app, platform)
  await keep(who, 'storeValues', 'computer', { value: COMPUTER_SETTING })
  const shown = (await snapshot(who, 'codex')).records.find(({ id }) => id === 'computer')?.data as { value: Record<string, unknown> }
  assert.deepEqual(shown.value, { models: {}, machine: 'desk', routes: { message: SETTINGS.routes.message }, enabled: {}, agents: {} })
})

test('what an old page saves in a conversation keeps its agent and model', async () => {
  const [, , stored, shown] = talk
  for (const change of [{ op: 'patch', data: { model: 'opus', pinned: true } }, { op: 'patch', data: { agent: 'claude', model: 'opus', pinned: true }, from: { model: null } }, { op: 'put', data: { ...shown, model: 'opus', pinned: true } }]) {
    const { result, now } = await edited(talk, change)
    assert.equal(result.status, 'applied')
    assert.deepEqual(now, { ...stored, pinned: true })
    assert.ok(!JSON.stringify(result).includes('madeup'))
  }
  const bare = await edited(['agentSessions', 'bare', { title: 'Bare', agent: 'madeup' }, {}], { op: 'patch', data: { model: 'opus' } })
  assert.deepEqual(bare.now, { title: 'Bare', agent: 'madeup' })
  const own = await edited(['agentSessions', 'own', { title: 'Own', agent: 'claude', model: 'opus' }, {}], { op: 'patch', data: { model: 'sonnet' } })
  assert.deepEqual(own.now, { title: 'Own', agent: 'claude', model: 'sonnet' })
})

test('an agent that a person chooses on an old page takes the place of the one it was not shown', async () => {
  const claude = { agent: 'claude', model: 'opus' }
  assert.equal((await edited(settings, { op: 'patch', data: { agent: 'codex' } })).now?.['agent'], 'codex')
  assert.deepEqual((await edited(settings, { op: 'patch', data: { routes: { chat: claude, message: SETTINGS.routes.message } } })).now?.['routes'], { chat: claude, message: SETTINGS.routes.message })
  assert.deepEqual((await edited(view, { op: 'put', data: { value: { tip: true, runWith: claude } } })).now, { value: { tip: true, runWith: claude } })
  const build = { ...claude, at: '2026-12-29T01:00:00.000Z' }
  for (const from of [undefined, { build: null }]) {
    const { result, now } = await edited(issue, { op: 'patch', data: { build }, ...(from && { from }) })
    assert.deepEqual([result.status, now?.['build']], ['applied', build])
  }
})

test('a page that names the agent can take it away', async () => {
  const { now } = await edited(settings, { op: 'patch', data: { models: { claude: 'opus' }, routes: {} } }, NEW)
  assert.deepEqual(now, { ...SETTINGS, models: { claude: 'opus' }, routes: {} })
})

test('an old page that sends a change again hears the same without the agent', async () => {
  const who = await testSignIn(app, platform)
  await keep(who, 'settings', 'computer', SETTINGS)
  const again = { mutationId: `again-${++made}`, op: 'patch', collection: 'settings', id: 'computer', data: { machine: 'laptop' } }
  assert.equal((await save(who, undefined, again)).status, 'applied')
  const second = await save(who, undefined, again)
  assert.equal(second.status, 'duplicate')
  assert.ok(!JSON.stringify(second).includes('madeup'))
  const late = await save(who, undefined, { op: 'patch', collection: 'settings', id: 'computer', baseRev: 1, data: { machine: 'desk' } })
  assert.equal(late.status, 'conflict')
  assert.ok(!JSON.stringify(late).includes('madeup'))
})

const WAITS = { name: 'Desk', agents: [{ id: 'claude', version: '1.0.0' }, { id: 'codex', version: '', problem: 'missing' }, { id: 'madeup', version: '', problem: 'unchecked' }] }

test('an agent without a version reaches only a page that names it, in its copy and live', async () => {
  const who = await testSignIn(app, platform)
  const seq = await write(who, 'computers', 'desk', WAITS)
  for (const [agents, seen] of [[undefined, ['claude']], ['!!', ['claude']], ['claude,codex', ['claude', 'codex']], ['claude,madeup', ['claude', 'madeup']], [NEW, ['claude', 'codex', 'madeup']]] as const) {
    assert.deepEqual((await snapshot(who, agents)).records.map(({ data }) => agentIds(data)), [seen], agents)
    assert.deepEqual((await stream(who, seq - 1, agents)).changes.map(({ data }) => agentIds(data)), [seen], agents)
  }
  assert.deepEqual((await snapshot(who, NEW)).records.at(-1)?.data, WAITS)
})

test('a page that names Claude Code and Codex shares no copy with one that names nothing', async () => {
  const who = await testSignIn(app, platform)
  const last = await write(who, 'computers', 'desk', WAITS)
  const [silent, says] = [await snapshot(who), await snapshot(who, 'claude,codex')]
  assert.equal((await load(who, 'claude,codex', silent.tag)).status, 200)
  assert.equal((await load(who, undefined, says.tag)).status, 200)
  assert.equal((await load(who, 'claude,codex', '', `?after=${last}`)).status, 200)
  assert.equal((await load(who, 'codex,claude', says.tag)).status, 304)
  assert.equal((await load(who, undefined, silent.tag)).status, 304)
})

test('an agent that isn’t installed costs an old page no fresh copy', async () => {
  const who = await testSignIn(app, platform)
  const last = await write(who, 'computers', 'desk', { ...WAITS, agents: WAITS.agents.slice(0, 2) })
  for (const tag of [`W/"${last}"`, '*']) assert.equal((await load(who, undefined, tag)).status, 304)
  const other = await write(who, 'computers', 'desk', { ...WAITS, agents: [WAITS.agents[0], { id: 'madeup', version: '', problem: 'missing' }] })
  assert.equal((await load(who, undefined, `W/"${other}"`)).status, 200)
})

test('a page that names nothing and kept a copy with an agent that is still being checked gets a fresh one', async () => {
  const who = await testSignIn(app, platform)
  const last = await write(who, 'computers', 'desk', { ...WAITS, agents: [WAITS.agents[0], { id: 'codex', version: '', problem: 'unchecked' }] })
  for (const tag of [`W/"${last}"`, '*']) assert.equal((await load(who, undefined, tag)).status, 200)
  assert.equal((await load(who, undefined, '', `?after=${last}`)).status, 200)
})

test('an old page does not see the order of an agent it does not know, and keeps it when it saves', async () => {
  const order = { claude: [{ source: 'claude/mark/one' }], madeup: [{ source: 'madeup/mark/one' }] }
  const stored = { agent: 'claude', models: {}, order }
  const who = await testSignIn(app, platform)
  const last = await write(who, 'settings', 'computer', stored)
  assert.equal((await load(who, undefined, `W/"${last}"`)).status, 200)
  assert.deepEqual((await snapshot(who)).records.find(({ id }) => id === 'computer')?.data, { ...stored, order: { claude: order.claude } })
  const result = await save(who, undefined, { op: 'patch', collection: 'settings', id: 'computer', data: { order: { claude: [] } } })
  assert.ok(result.status === 'applied' && !JSON.stringify(result).includes('madeup'))
  assert.deepEqual((await snapshot(who, NEW)).records.find(({ id }) => id === 'computer')?.data, { ...stored, order: { claude: [], madeup: order.madeup } })
})
