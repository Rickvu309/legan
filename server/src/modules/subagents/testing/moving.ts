import assert from 'node:assert/strict'
import type { RunSpec } from '../../machines/index.ts'
import { sourceOf, type Bench, type Computer } from './bench.ts'
import { FORKS } from './asks.ts'
import { calm } from './work.ts'

export async function laptopFor(s: Bench): Promise<Computer> {
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { agents: FORKS })
  await s.roomy(laptop)
  return laptop
}

export async function asksToMove(s: Bench, spec: RunSpec, to: Computer): Promise<void> {
  const res = await s.app.request(`/api/runs/${spec.id}/move`, { method: 'POST', headers: s.person.headers, body: JSON.stringify({ pick: { source: sourceOf('claude'), machine: to.machineId } }) })
  assert.equal(res.status, 200, await res.text())
}

export async function movesTo(s: Bench, spec: RunSpec, to: Computer, from: Computer = s.desk): Promise<RunSpec> {
  await asksToMove(s, spec, to)
  const tells = async (at: Computer, { id, leaseToken }: RunSpec, events: object[]) => {
    const told = await s.call(`/api/runner/runs/${id}/events`, at.token, { leaseToken, events: [{ seq: 1, type: 'started', sessionId: `agent-${id.replace('_', '-')}` }, ...events] })
    assert.equal(told.status, 200, await told.text())
  }
  await tells(from, spec, [{ seq: 2, type: 'stopped' }])
  await calm(s)
  const next = (await s.poll(to)).find(({ sessionId }) => sessionId === spec.sessionId)
  assert.ok(next, 'the work goes on there')
  await tells(to, next, [])
  return next
}
