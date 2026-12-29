import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createApp, migrate, Secret, type Module } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Change, type Snapshot, type WorkspaceHandle } from './index.ts'

const platform = await testPlatform()
await migrate(platform.db, [identity, workspace])
const probe: { ws?: WorkspaceHandle } = {}
const probeModule: Module = {
  name: 'probe',
  migrations: new URL('./migrations/', import.meta.url),
  start(_platform, use) {
    probe.ws = use(workspace)
    for (const collection of ['computers', 'agentAccounts', 'aiSources']) probe.ws.policy(collection, { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    return {}
  },
}
const app = createApp([identity, workspace, probeModule], platform)
platform.config.edgeSecret = new Secret('test-key')
after(() => platform.close())

type Person = Awaited<ReturnType<typeof testSignIn>>
const NEW = 'claude,codex,madeup'
const said = (agents?: string): Record<string, string> => (agents === undefined ? {} : { 'x-legan-agents': agents })
let made = 0

async function write(who: Person, collection: string, id: string, data: Record<string, unknown> | null): Promise<number> {
  const at = { mutationId: `machines:${++made}`, collection, id }
  const [result] = await probe.ws!.mutate(who.accountId, 'server:machines', [data ? { ...at, op: 'put', person: who.accountId, data } : { ...at, op: 'delete' }])
  assert.ok(result?.status === 'applied')
  return result.seq
}

const load = (who: Person, agents?: string, tag = '', query = '') => app.request('/api/sync/snapshot' + query, { headers: { ...who.headers, ...said(agents), ...(tag && { 'if-none-match': tag }) } })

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

for (const collection of ['computers', 'agentAccounts', 'aiSources']) {
  test(`an old page that kept a copy with an agent it does not know in ${collection} gets a fresh one`, async () => {
    const who = await testSignIn(app, platform)
    const last = await write(who, collection, 'one', collection === 'computers' ? COMPUTER : { agent: 'madeup', machine: 'desk' })
    for (const tag of [`W/"${last}"`, '*']) assert.equal((await load(who, undefined, tag)).status, 200)
    assert.equal((await load(who, undefined, '', `?after=${last}`)).status, 200)
    const { tag } = await snapshot(who)
    assert.equal((await load(who, undefined, tag)).status, 304)
  })
}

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

test('a page that names nothing and kept a copy with an agent without a version gets a fresh one', async () => {
  const who = await testSignIn(app, platform)
  const last = await write(who, 'computers', 'desk', { ...WAITS, agents: WAITS.agents.slice(0, 2) })
  for (const tag of [`W/"${last}"`, '*']) assert.equal((await load(who, undefined, tag)).status, 200)
  assert.equal((await load(who, undefined, '', `?after=${last}`)).status, 200)
})
