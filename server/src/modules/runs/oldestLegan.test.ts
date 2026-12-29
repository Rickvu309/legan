import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, can, nameOf } from '../../platform/agents/agentList.ts'
import { MARK, account, bench } from './testing/router.ts'

const REPORTED = AGENT_IDS.map(id => ({ id, name: nameOf(id), version: AGENTS[id].oldestBuilder ?? AGENTS[id].oldest }))
const OTHERS = AGENT_IDS.filter(id => !can(id, 'outsideText'))

for (const router of [false, true]) test(`each agent has its own oldest Legan for text from someone else, ${router ? 'with' : 'without'} the choice of accounts`, async t => {
  for (const agent of AGENT_IDS) {
    const { modesFrom } = AGENTS[agent]
    t.after(() => Object.assign(AGENTS[agent], { modesFrom }))
  }
  const s = await bench({ router })
  const desk = await s.pair(s.person.accountId, 'Desk')
  const poll = async (version: string) =>
    (await s.poll(desk, [account('claude', MARK)], [], REPORTED, { version })).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
  await poll('0.2.150')
  await s.set({ machine: desk.machineId })
  await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: 'mail', collection: 'issues', id: 'MAIL', op: 'put', data: { title: 'From a client', outside: true } as never }])
  const start = async () => s.run((await s.start({ issueId: 'MAIL' })).id)
  for (const agent of OTHERS) Object.assign(AGENTS[agent], { modesFrom: '0.2.200' })
  const first = await start()
  assert.deepEqual(await poll('0.2.150'), [first.id])
  await s.runs.stop(s.person.accountId, first.id)
  Object.assign(AGENTS.claude, { modesFrom: '0.2.200' })
  const second = await start()
  assert.deepEqual(await poll('0.2.150'), [])
  await s.settled()
  const waiting = await s.run(second.id)
  assert.equal(waiting.state, 'queued')
  assert.match(waiting.queuedReason ?? '', /too old/)
  assert.deepEqual(await poll('0.2.200'), [second.id])
})
