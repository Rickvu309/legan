import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { account, bench, MARK } from './testing/router.ts'

const MINE = { id: 'src-mine', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: null, rev: 1, problem: null }
const HIDDEN = { ...MINE, id: 'src-hidden', agent: 'codex', name: 'Hidden gateway' }
const EVERY = [[MINE, HIDDEN], [MINE], [MINE, { ...HIDDEN, host: 'other.example.net', rev: 2 }]]
const ACCOUNTS = [account('claude', MARK), account('codex', null)]

async function world() {
  const s = await bench()
  const desk = await s.computer('Desk')
  const tell = (sources: unknown[]) => s.poll(desk, ACCOUNTS, [], undefined, { sources })
  const sources = async () => (await s.records.snapshot(s.person.accountId)).records.flatMap(({ collection, data }) => (collection === 'aiSources' && data ? [data] : [])).toSorted((a, b) => String(a['name']).localeCompare(String(b['name'])))
  const offered = async () => {
    const { platform, machines, person } = s
    const computers = await machines.list(person.accountId)
    return (await machines.addresses.places(platform.db, person.accountId, computers)).map(({ label, state }) => [label, state])
  }
  await tell([MINE, HIDDEN])
  return { ...s, desk, tell, sources, offered, before: await sources() }
}

test('a stored AI address of an agent that can’t use one stays as it is through every report, and is offered nowhere', async t => {
  const s = await world()
  const { desk, tell, sources, offered, before } = s
  const both = [['Hidden gateway', 'ready'], ['My gateway', 'ready']]
  assert.deepEqual((await offered()).toSorted(), both)

  const ability = t.mock.property(AGENTS.codex.can, 'addresses', false)
  for (const reported of EVERY) {
    await tell(reported)
    assert.deepEqual(await sources(), before)
    assert.deepEqual(await offered(), [['My gateway', 'ready']])
  }
  const hidden = before.find(({ name }) => name === 'Hidden gateway')?.['source']
  assert.equal(await machinesHeld(s, desk.machineId, String(hidden)), null)

  ability.mock.restore()
  assert.deepEqual((await offered()).toSorted(), both)
  assert.notEqual(await machinesHeld(s, desk.machineId, String(hidden)), null)
})

test('a stored AI address of an agent that is closed to the owner of the computer stays as it is through every report, and is back once it is open', async t => {
  t.mock.property(AGENTS.codex, 'byChoice', true)
  const { platform, tell, sources, offered, before } = await world()
  const { openAgents } = platform.config
  platform.config.openAgents = async () => agent => agent !== 'codex'
  for (const reported of EVERY) {
    await tell(reported)
    assert.deepEqual(await sources(), before)
  }
  assert.ok((await offered()).some(([label, state]) => label === 'My gateway' && state === 'ready'))
  platform.config.openAgents = openAgents
  await tell([MINE, { ...HIDDEN, name: 'Renamed gateway', rev: 3 }])
  assert.deepEqual((await offered()).toSorted(), [['My gateway', 'ready'], ['Renamed gateway', 'ready']])
})

const machinesHeld = ({ platform, machines }: Awaited<ReturnType<typeof bench>>, machineId: Parameters<typeof machines.addresses.held>[1]['machineId'], source: string) =>
  machines.addresses.held(platform.db, { machineId, version: '99.0.0' }, source)
