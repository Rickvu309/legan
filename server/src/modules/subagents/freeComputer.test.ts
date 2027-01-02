import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { bench, type Bench, type Computer } from './testing/bench.ts'
import { toolsOf } from './testing/tools.ts'

async function sized(s: Bench, at: Computer, atOnce: number) {
  const res = await s.app.request(`/api/machines/${at.machineId}/at-once`, { method: 'PUT', headers: s.person.headers, body: JSON.stringify({ atOnce }) })
  assert.ok(res.ok)
}

async function two(usual: 'none' | 'Desk' | 'Lab', desk: number, lab: number) {
  const s = await bench()
  const other = await s.pair('Lab')
  await s.poll(other)
  await sized(s, s.desk, desk)
  await sized(s, other, lab)
  await s.settings({}, usual === 'none' ? {} : { machine: usual === 'Desk' ? s.desk.machineId : other.machineId })
  const main = await s.main({ pick: { agent: 'claude', machine: s.desk.machineId, chosen: true } })
  return { s, main, lab: other }
}

for (const usual of ['none', 'Desk', 'Lab'] as const) for (const first of ['Desk', 'Lab']) test(`three sub-agents of a chat on Desk all start at once, with ${usual} as the default and ${first} asking first`, async () => {
  const { s, main, lab } = await two(usual, 2, 4)
  const subs = [await s.started(main.id), await s.started(main.id), await s.started(main.id)]
  const asks = [() => s.poll(s.desk, { running: [main.id] }), () => s.poll(lab)]
  const counts = new Map<string, number>()
  for (const ask of first === 'Desk' ? asks : asks.toReversed()) await ask()
  for (const { run } of subs) {
    const { state, machineId } = await s.run(run)
    assert.equal(state, 'running')
    counts.set(machineId!, (counts.get(machineId!) ?? 0) + 1)
  }
  assert.ok((counts.get(s.desk.machineId) ?? 0) <= 1, 'the main agent holds the other place on Desk')
})

test('a sub-agent that the agent put on a named computer waits there, also with a free place elsewhere', async () => {
  const { s, main, lab } = await two('none', 1, 4)
  const { run } = await s.started(main.id, { pick: { machine: s.desk.machineId } })
  await s.poll(s.desk, { running: [main.id] })
  assert.deepEqual(await s.poll(lab), [])
  assert.deepEqual([(await s.run(run)).state, (await s.run(run)).queuedReason], ['queued', 'Waiting for “Desk”. This is next.'])
})

test('the next message to a sub-agent goes to the computer of its conversation, also when that one is full and another is free', async () => {
  const { s, main } = await two('Desk', 2, 4)
  const sub = await s.started(main.id)
  await s.done(await s.works(sub.run))
  await sized(s, s.desk, 1)
  const next = await s.started(main.id, { to: sub.session })
  assert.equal((await s.run(next.run)).queuedReason, 'Waiting for “Desk”. This is next.')
})

for (const first of ['Desk', 'Lab']) test(`three parts of one call spread over one free place on Desk and two on Lab, with ${first} asking first`, async () => {
  const { s, main, lab } = await two('none', 2, 2)
  await (await toolsOf(s, main.id)).begin({}, {}, {})
  const asks = [() => s.poll(s.desk, { running: [main.id] }), () => s.poll(lab)]
  for (const ask of first === 'Desk' ? asks : asks.toReversed()) await ask()
  const all = await Promise.all((await s.subagents.list(s.me, main.id as RunId)).map(({ run }) => s.run(run)))
  assert.deepEqual(all.map(({ state }) => state), ['running', 'running', 'running'])
  assert.deepEqual(all.map(({ machineId }) => machineId).toSorted(), [s.desk.machineId, lab.machineId, lab.machineId].toSorted())
})
