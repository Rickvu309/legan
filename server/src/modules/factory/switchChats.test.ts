import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { whileWaiting } from '../runs/testing/kept.ts'
import { CLOSES } from './testing/agent.ts'
import { setupBuilds } from './testing/builds.ts'

const MINUTE = 60_000

type Said = { run?: { id: string }; error?: { code: string } }

async function bench(router: boolean) {
  const s = await setupBuilds({}, { router })
  const lab = await s.computer(s.person, 'Lab')
  await lab.claim([], CLOSES)
  let n = 0
  const post = async (path: string, body: object = {}) => {
    const { status, body: said } = await s.call<Said>(s.person, 'POST', path, { requestId: `page-${++n}`, ...body })
    await s.platform.outbox.drain()
    return { status, code: said.error?.code, id: said.run?.id }
  }
  const onDesk = router ? { pick: { agent: 'claude', machine: s.desk.machineId, model: 'haiku' } } : { agent: 'claude', model: 'haiku', machineId: s.desk.machineId }
  const ask = () => post('/runs', { sessionId: 'chat', message: `Message ${n}`, ...onDesk, projectId: 'portal', factory: { record: s.requirement.id } })
  const works = async () => {
    const { id } = await ask()
    const run = (await s.desk.claim([], CLOSES)).find(one => one.id === id)
    assert.ok(run)
    await s.desk.report(run, [{ seq: 1, type: 'started', sessionId: 'agent-1', model: 'haiku' }])
    return run
  }
  const ends = async (last: Record<string, unknown>) => {
    const run = await works()
    assert.equal(await s.desk.report(run, [{ seq: 2, ...last }]), 200)
    return run.id
  }
  const off = () => s.turn(s.person, false)
  const turns = async () => (await s.records.get(s.person.accountId, 'agentSessions', 'chat'))?.data?.runs.length
  const taken = async () => [...await s.desk.claim([], CLOSES), ...await lab.claim([], CLOSES)].map(({ id }) => id)
  const run = async (id: string) => s.runs.get(s.person.accountId, id as RunId)
  return { ...s, lab, post, ask, works, ends, off, turns, taken, run }
}

type Bench = Awaited<ReturnType<typeof bench>>

const STARTS: Record<string, [last: Record<string, unknown>, start: (s: Bench, id: string) => ReturnType<Bench['post']>]> = {
  'a next message': [{ type: 'done', text: 'Done.', files: [] }, s => s.ask()],
  'an answer': [{ type: 'question', text: 'Which time zone?' }, (s, id) => s.post(`/runs/${id}/answer`, { text: 'In UTC.' })],
  'a second try': [{ type: 'failed', error: 'disk full' }, (s, id) => s.post(`/runs/${id}/rerun`)],
}

for (const router of [true, false]) for (const [what, [last, start]] of Object.entries(STARTS)) {
  test(`with ROUTER=${router ? 'on' : 'off'}, ${what} in a Factory chat that waits while the switch goes off starts nothing`, async () => {
    const s = await bench(router)
    const id = await s.ends(last)
    const { status, code } = await whileWaiting(s.platform, id, () => start(s, id), s.off)
    assert.deepEqual([status, code, await s.turns(), await s.taken()], [403, 'factory_off', 1, []])
    await s.turn(s.person, true)
    assert.equal((await start(s, id)).status, 200)
    assert.deepEqual([await s.turns(), (await s.taken()).length], [2, 1])
  })
}

test('a Factory chat on its way to another computer ends there when the switch goes off, with the reason', async () => {
  const s = await bench(true)
  const run = await s.works()
  assert.equal((await s.post(`/runs/${run.id}/move`, { pick: { agent: 'claude', machine: s.lab.machineId } })).status, 200)
  await s.off()
  assert.equal(await s.desk.report(run, [{ seq: 2, type: 'stopped' }]), 200)
  await s.platform.outbox.drain()
  const { state, moving } = (await s.run(run.id))!
  assert.deepEqual([state, moving?.state, moving?.text, await s.turns(), await s.taken()], ['stopped', 'refused', 'The software factory is off. Turn it on in Settings, Software factory, then try again.', 1, []])
})

test('a Factory chat in line that is sent to another computer while the switch is off is not taken there', async () => {
  const s = await bench(true)
  const { id } = await s.ask()
  assert.ok(id)
  await s.off()
  await s.post(`/runs/${id}/move`, { pick: { agent: 'claude', machine: s.lab.machineId } })
  assert.deepEqual(await s.taken(), [])
  const run = await s.run(id)
  assert.deepEqual([run?.state, run?.reason], ['failed', 'factory_off'])
})

test('a Factory chat handed to a computer that never took it is not handed out again while the switch is off', async () => {
  const s = await bench(true)
  const { id } = await s.ask()
  assert.deepEqual(await s.taken(), [id])
  await s.off()
  s.platform.clock.advance(MINUTE / 12)
  assert.deepEqual(await s.taken(), [])
  assert.equal((await s.run(id!))?.reason, 'factory_off')
})
