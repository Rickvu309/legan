import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench, type Bench } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { family } from './testing/turns.ts'

async function waiting(count = 2) {
  const s = await bench()
  const f = await family(s, count)
  await s.done(f.main)
  await s.report(f.specs[0]!, [{ type: 'failed', error: 'No' }])
  await s.drain()
  const [wake] = await f.wakes()
  assert.equal(wake?.state, 'queued')
  return { s, ...f, wake: wake! }
}

test('a waiting wake-up that the person sent to another computer stays there when a result replaces it', async () => {
  const { s, specs, wake, wakes } = await waiting()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop)
  await s.runs.rerun(s.me, wake.id, { startedBy: s.me, pick: { agent: 'claude', machine: laptop.machineId } })
  const moved = (await wakes()).at(-1)!
  assert.equal(moved.only, laptop.machineId)
  assert.match(moved.prompt, /A1 “Part 1” failed/)
  for (let i = 0; i < 40; i++) {
    s.platform.clock.advance(5000)
    await s.poll(s.desk, { running: [specs[1]!.id] })
    await s.runs.sweep()
    await s.drain()
  }
  await s.report(specs[1]!, [{ type: 'done', text: 'Two.' }])
  await s.drain()
  const next = (await wakes()).at(-1)!
  assert.notEqual(next.id, wake.id)
  assert.match(next.prompt, /Two\./)
  assert.equal(next.only, laptop.machineId)
  assert.deepEqual(await s.poll(s.desk), [])
})

const OFF: Record<string, (s: Bench, session: string) => unknown> = {
  'the chat is deleted': (s, session) => s.write('agentSessions', session, null),
  'the setting is off': s => s.write('settings', 'computer', { agent: 'claude', models: {}, subagents: { on: false } }),
  'the switch is off': s => { s.platform.config.subagents = { ...s.platform.config.subagents, mode: 'off', on: () => false } },
}

for (const [name, off] of Object.entries(OFF)) {
  test(`no computer gets a waiting wake-up when ${name}`, async () => {
    const { s, session, wake, turns } = await waiting(1)
    await off(s, session)
    assert.deepEqual((await s.poll(s.desk)).map(({ id }) => id), [])
    s.platform.clock.advance(60_000)
    await s.drain()
    assert.deepEqual((await s.poll(s.desk)).map(({ id }) => id), [])
    const run = (await turns()).find(({ id }) => id === wake.id)!
    assert.equal(run.state, 'stopped')
  })
}

test('with the setting on again, the results go with the person’s next message', async () => {
  const { s, write, turns } = await waiting(1)
  await OFF['the setting is off']!(s, '')
  await s.poll(s.desk)
  await s.settings({})
  await write()
  assert.match((await turns()).at(-1)!.prompt, /A1 “Part 1” failed/)
})

test('one that is lost a second time is told a second time, once', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 1)
  await s.done(main)
  const spec = specs[0]!
  let seq = 0
  const say = (event: object) => s.call(`/api/runner/runs/${spec.id}/events`, s.desk.token, { leaseToken: spec.leaseToken, events: [{ seq: ++seq, ...event }] })
  await say({ type: 'started', sessionId: 'agent-1' })
  const away = async () => {
    for (let i = 0; i < 60; i++) {
      s.platform.clock.advance(5000)
      await s.runs.sweep()
      await s.drain()
    }
  }
  for (const times of [1, 2]) {
    await away()
    assert.equal((await wakes()).length, times)
    await s.done(await s.works((await wakes()).at(-1)!.id))
    await say({ type: 'text', text: 'Back.' })
    await s.drain()
  }
  assert.match((await wakes())[1]!.prompt, /has lost contact with its computer/)
})

test('files of all sub-agents share the room, and the lines say what is there', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 3)
  await s.done(main)
  for (const [i, count] of [12, 8, 2].entries()) {
    const files: string[] = []
    for (let k = 0; k < count; k++) files.push(await makes(s, specs[i]!, i === 2 ? `${k ? 'south' : 'north'}/report.md` : `out/f${k}.md`, `${i}-${k}`))
    await s.done(specs[i]!, { files, text: `Text ${i}.` })
  }
  await s.drain()
  const [wake] = await wakes()
  const paths = (await s.run(wake!.id)).inputs.map(({ path }) => path)
  assert.deepEqual(['A1/', 'A2/', 'A3/'].map(folder => paths.filter(path => path.startsWith(folder)).length), [10, 8, 2])
  assert.deepEqual(paths.filter(path => path.startsWith('A3/')), ['A3/report.md', 'A3/report (2).md'])
  assert.match(wake!.prompt, /10 of its 12 files are in the folder “A1”/)
})
