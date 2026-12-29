import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { createApp, migrate, Secret, type Module } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Snapshot, type WorkspaceHandle } from './index.ts'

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
    return {}
  },
}
const app = createApp([identity, workspace, probeModule], platform)
platform.config.edgeSecret = new Secret('test-key')
after(() => platform.close())

const closed = new Set<string>()
let asked = 0
platform.config.openAgents = async () => {
  asked++
  return agent => !closed.has(agent)
}
beforeEach(() => {
  closed.clear()
  closed.add('madeup')
})

type Person = Awaited<ReturnType<typeof testSignIn>>
const PAGE = 'claude,madeup'
let made = 0

async function write(who: Person, owner: 'machines' | 'runs', collection: string, id: string, data: Record<string, unknown>): Promise<number> {
  const [result] = await probe.ws!.mutate(who.accountId, `server:${owner}`, [{ mutationId: `${owner}:${++made}`, collection, id, op: 'put', ...(owner === 'machines' && { person: who.accountId }), data }])
  assert.ok(result?.status === 'applied')
  return result.seq
}

async function furnished() {
  const who = await testSignIn(app, platform)
  await write(who, 'machines', 'computers', 'desk', { name: 'Desk', agents: [{ id: 'claude', version: '1.0.0' }, { id: 'madeup', version: '1.0.0' }] })
  await write(who, 'machines', 'agentAccounts', 'known', { agent: 'claude', machine: 'desk' })
  await write(who, 'machines', 'agentAccounts', 'other', { agent: 'madeup', machine: 'desk' })
  await write(who, 'machines', 'aiSources', 'elsewhere', { agent: 'madeup', machine: 'desk' })
  const last = await write(who, 'runs', 'agentRuns', 'run', { agent: 'madeup', machine: 'desk', text: 'Done' })
  return { who, last }
}

const load = (who: Person, headers: Record<string, string> = {}, agents = PAGE) => app.request('/api/sync/snapshot', { headers: { ...who.headers, ...(agents && { 'x-legan-agents': agents }), ...headers } })

async function copy(who: Person, agents?: string) {
  const response = await load(who, {}, agents)
  assert.equal(response.status, 200)
  return { ...((await response.json()) as Snapshot & { closed?: string[] }), tag: response.headers.get('etag') ?? '' }
}

async function stream(who: Person, after: number, more = '') {
  const response = await app.request(`/api/sync/stream?after=${after}&agents=${PAGE}${more}`, { headers: who.headers })
  const body = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  while (!/event: (?:ready|resync)\n/.test(text)) {
    const part = await body.read()
    assert.ok(!part.done, 'the stream ended early')
    text += part.value
  }
  await body.cancel()
  return text
}

const seen = ({ records }: Snapshot) => records.map(({ id }) => id).toSorted()

test('a page gets no computer’s agent, account or address that is not open to its reader, and keeps the history', async () => {
  const { who } = await furnished()
  const hidden = await copy(who)
  assert.deepEqual([seen(hidden), hidden.closed], [['desk', 'known', 'run'], ['madeup']])
  assert.deepEqual(hidden.records.find(({ id }) => id === 'desk')?.data?.['agents'], [{ id: 'claude', version: '1.0.0' }])
  assert.equal(hidden.records.find(({ id }) => id === 'run')?.data?.['agent'], 'madeup')
  const text = await stream(who, 0)
  assert.equal(text.split('event: change\n').length - 1, 5)
  assert.equal(text.split('"op":"delete"').length - 1, 2)
  assert.equal(text.split('madeup').length - 1, 1)

  closed.clear()
  const open = await copy(who)
  assert.deepEqual([seen(open), open.closed], [['desk', 'elsewhere', 'known', 'other', 'run'], undefined])
})

test('a copy is loaded once more when an agent opens or closes', async () => {
  const { who, last } = await furnished()
  const number = { 'if-none-match': `W/"${last}"`, 'x-legan-copy-agents': PAGE }
  const hidden = await copy(who)
  assert.equal((await load(who, { 'if-none-match': hidden.tag })).status, 304)
  assert.equal((await load(who, { ...number, 'x-legan-copy-closed': 'madeup' })).status, 304)
  assert.equal((await load(who, number)).status, 200)
  closed.clear()
  assert.equal((await load(who, { 'if-none-match': hidden.tag })).status, 200)
  assert.equal((await load(who, { ...number, 'x-legan-copy-closed': 'madeup' })).status, 200)
  assert.equal((await load(who, number)).status, 304)
  const open = await copy(who)
  assert.equal((await load(who, { 'if-none-match': open.tag })).status, 304)
  closed.add('madeup')
  assert.equal((await load(who, { 'if-none-match': open.tag })).status, 200)
})

test('a page that connects again with a copy from before an agent opened or closed is told to load once more', async () => {
  const { who, last } = await furnished()
  assert.match(await stream(who, last, '&closed=madeup'), /event: ready\n/)
  assert.match(await stream(who, last, '&closed='), /event: resync\n/)
  assert.match(await stream(who, last), /event: ready\n/)
  closed.clear()
  assert.match(await stream(who, last, '&closed=madeup'), /event: resync\n/)
  assert.match(await stream(who, last, '&closed='), /event: ready\n/)
})

test('a page that names no agent costs no look at what is open', async () => {
  const { who } = await furnished()
  asked = 0
  const old = await copy(who, '')
  assert.deepEqual([seen(old), old.closed, asked], [['desk', 'known', 'run'], undefined, 0])
})
