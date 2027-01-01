import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AiKind, HubHolds } from '../../../../shared/index.ts'
import { account, AGENTS, bench, MARK, OTHER, REPO, SHARED } from './testing/router.ts'

const HUB = { hub: { rev: null, state: { address: '100.64.0.9:47820', version: '0.2.40', accounts: [], callers: [] } } }
const SIGNED_OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))
const WORK = { chat: { kind: 'chat' }, document: { kind: 'document', documentId: 'doc-1' }, message: { kind: 'message' }, thread: { kind: 'thread' }, factory_chat: { kind: 'factory_chat' }, build: { kind: 'build', repository: REPO } } as const
const KINDS = Object.keys(WORK) as (keyof typeof WORK)[]

async function withHub(onLaptop: object[] = []) {
  const s = await bench({ hub: { mode: 'on' } })
  const laptop = await s.pair(s.person.accountId, 'Laptop')
  const desktop = await s.pair(s.person.accountId, 'Desktop')
  await s.poll(laptop, onLaptop, [], onLaptop.length ? AGENTS.slice(0, 1) : SIGNED_OUT)
  await s.poll(desktop, [account('claude', MARK)], [], AGENTS.slice(0, 1), HUB)
  const holds = async () => (await (await s.request('GET', `/api/machines/${desktop.machineId}/hub/accounts`, { headers: s.person.headers })).json()) as HubHolds
  const { accounts: [held] } = await holds()
  assert.ok(held?.source)
  const route = { agent: 'claude', source: held.source, model: null }
  const choose = (kinds: readonly AiKind[], more: object = {}) => s.set({ routes: Object.fromEntries(kinds.map(kind => [kind, route])), ...more })
  const beats = { Laptop: () => s.poll(laptop, onLaptop, [], onLaptop.length ? AGENTS.slice(0, 1) : SIGNED_OUT), Desktop: () => s.poll(desktop, [account('claude', MARK)], [], AGENTS.slice(0, 1), HUB) }
  const goesTo = async (kind: keyof typeof WORK) => {
    const { id } = await s.start(WORK[kind])
    for (const [name, on] of [['Laptop', laptop], ['Desktop', desktop]] as const) {
      const given = (await beats[name]()).flatMap(command => command.type === 'run' ? [command.run] : []).find(run => run.id === id)
      if (!given) continue
      assert.equal((await s.run(id)).machineId, on.machineId)
      await s.finish(on, id, given.leaseToken)
      return name
    }
    return null
  }
  return { ...s, laptop, desktop, held, choose, goesTo }
}

test('with Claude signed in only on the hub, a document runs on the hub and says so', async () => {
  const s = await withHub()
  assert.equal(s.held.source, SHARED)
  assert.equal(await s.goesTo('document'), 'Desktop')
})

test('each kind chosen for the hub’s account goes to the hub, and a kind that was not chosen stays where it was', async () => {
  const s = await withHub([account('claude', OTHER)])
  await s.set({ machine: s.laptop.machineId })
  for (const kind of KINDS) assert.equal(await s.goesTo(kind), 'Laptop', kind)
  await s.choose(['document', 'chat'], { machine: s.laptop.machineId })
  for (const kind of KINDS) assert.equal(await s.goesTo(kind), kind === 'document' || kind === 'chat' ? 'Desktop' : 'Laptop', kind)
  await s.choose(KINDS, { machine: s.laptop.machineId })
  for (const kind of KINDS) assert.equal(await s.goesTo(kind), 'Desktop', kind)
})

test('an account that is also on another computer runs on the hub once the hub is the usual computer', async () => {
  const s = await withHub([account('claude', MARK)])
  await s.choose(KINDS, { machine: s.laptop.machineId })
  assert.equal(await s.goesTo('document'), 'Laptop')
  await s.choose(KINDS, { machine: s.desktop.machineId })
  for (const kind of KINDS) assert.equal(await s.goesTo(kind), 'Desktop', kind)
})
