import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupConnection } from './testing/connection.ts'

const heard: string[] = []
const say = (...parts: unknown[]) => void heard.push(parts.map(part => typeof part === 'string' ? part : JSON.stringify(part)).join(' | '))






test('E cancel of a waiting, answered and lost build by an agent, with the computer coming back', async t => {
  for (const state of ['waiting', 'answered', 'lost', 'claimed'] as const) {
    const s = await setupConnection(t)
    const id = await s.add()
    await s.builds.start(s.agent, id, { requestId: 'one', pick: s.pick })
    const [spec] = await s.desk.claim()
    if (state === 'waiting' || state === 'answered') await s.desk.report(spec!, [{ seq: 1, type: 'question', text: 'Which?' }])
    if (state === 'lost') { await s.desk.report(spec!, [{ seq: 1, type: 'started' }]); await s.lose() }
    if (state === 'answered') await s.call(s.person, 'POST', `/runs/${spec!.id}/answer`, { requestId: 'answer', text: 'One.' })
    await s.handle.plan.moveWorkOrder(s.agent, id, 'cancel', { requestId: 'c' })
    const now = async () => { const run = await s.runOf(id); return [run?.state, run?.stopRequested] }
    const atOnce = await now()
    const early = state === 'answered' ? (await s.desk.claim()).length : 0
    await s.platform.outbox.drain()
    const claimed = (await s.desk.claim(state === 'lost' || state === 'claimed' ? [spec!.id] : [])).length
    say('E', state, atOnce, 'claimed before the handlers', early, 'after', await now(), 'claimed', claimed, await s.stage(id))
  }
})

test('F two ends at once, both orders, against a claim', async t => {
  const s = await setupConnection(t)
  s.register()
  const ends = { cancel: (id: string, k: string) => s.handle.plan.moveWorkOrder(s.agent, id, 'cancel', { requestId: k }), stop: (id: string, k: string) => s.builds.stop(s.agent, `${id}:1`, { requestId: k }), all: (_: string, k: string) => s.builds.stopAll(s.agent, 'portal', { requestId: k }), disconnect: () => s.disconnect(), off: () => s.turn(s.person, false) }
  for (const [a, one] of Object.entries(ends)) for (const [b, two] of Object.entries(ends)) {
    if (a === b) continue
    await s.platform.db.query('update connection set open = true')
    await s.turn(s.person, true)
    await s.platform.outbox.drain()
    for (const spec of await s.desk.claim()) await s.desk.report(spec, [{ seq: 1, type: 'failed', error: 'Broke.' }])
    const [id, waits] = [await s.add(), await s.add([s.id])]
    const pressed = await s.builds.startMany(s.agent, { requestId: `go-${a}-${b}`, project: 'portal', orders: [id, waits], pick: s.pick })
    const results = await Promise.allSettled([one(id, `${a}-${b}-1`), s.desk.claim(), two(id, `${a}-${b}-2`)])
    await s.platform.outbox.drain()
    await s.desk.claim()
    for (let i = 0; i < 2; i++) { s.platform.clock.advance(61_000); await s.look() }
    say('F', `${a} + ${b}`, results.map(result => result.status === 'fulfilled' ? 'ok' : (result.reason as Error & { code?: string }).code ?? String(result.reason)), await s.stage(id), (await s.orderOf(id)).data.attempts ? (await s.runOf(id))?.state : pressed, 'waits', (await s.orderOf(waits)).data.line)
    await s.call(s.person, 'POST', '/factory/projects/portal/stop-all', { requestId: `end-${a}-${b}` })
    await s.platform.outbox.drain()
  }
})

test('shows what was seen', () => {
  process.stdout.write(heard.map(line => `PROBE ${line}\n`).join(''))
  assert.fail('shown')
})
