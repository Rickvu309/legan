import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chat, CLAUDE } from './testing/chat.ts'

test('a page with very many strings is read quickly', async t => {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  await c.write('Why did it stop?')
  c.at(1000)
  await c.handle.look()
  const [run] = await computer.poll()
  assert.ok(run)
  assert.equal(await computer.report(run, [{ type: 'started' }]), 200)
  const marks = Array.from({ length: 200 }, (_, i) => i.toString(16).padStart(16, 'c'))
  await c.db.query("update bot_turns set marks = $1 where state = 'running'", [marks])
  const lines = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`)
  const steps = Array.from({ length: 499 }, (_, i) => ({ type: 'step', id: `s${i}`, kind: 'tool', title: `It is ${marks[199]}.`, lines }))
  for (let i = 0; i < steps.length; i += 200) assert.equal(await computer.report(run, steps.slice(i, i + 200), i + 2), 200)
  const from = performance.now()
  const res = await c.app.request(`/api/runs/${run.id}/events?after=0`, { headers: c.headers })
  const { events } = (await res.json()) as { events: { title?: string; lines?: string[] }[] }
  const took = performance.now() - from
  assert.equal(events.length, 500)
  assert.ok(events.slice(1).every(event => event.title === 'It is other work.' && event.lines?.length === 400 && event.lines[399] === 'line 400'))
  assert.ok(took < 3000, `${Math.round(took)} ms`)
})
