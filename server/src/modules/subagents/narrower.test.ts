import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { change } from '../runs/testing/turns.ts'
import { answer, asker, askRun, leaves, office, oldChat, question, wakesOf } from './testing/asks.ts'
import { bench, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const NEAR = { projectId: 'near' }

async function look(s: Bench, ids: readonly string[]) {
  const asked = ids as readonly RunId[]
  const open = (within?: Parameters<Bench['runs']['openRuns']>[3]) => s.platform.db.tx(tx => s.runs.openRuns(tx, { workspace: s.me, person: s.me }, asked, within))
  const [wide, narrow] = [await open(), await open(async () => id => id === 'near')]
  return { wide: asked.map(id => wide.has(id)), narrow: asked.map(id => narrow.has(id)) }
}

test('in a narrower scope a turn with the result of a sub-agent is open only while the work of that sub-agent is', async () => {
  const s = await bench()
  await s.write('projects', 'near', { name: 'Near' })
  const { main, specs, wakes } = await family(s, 1, NEAR)
  await s.done(main)
  await s.done(specs[0]!, { text: 'Found it.' })
  await s.drain()
  const [wake] = await wakes()
  assert.match(wake!.prompt, /Found it\./)
  const ids = [main.id, wake!.id]
  assert.deepEqual(await look(s, ids), { wide: [true, true], narrow: [true, true] })
  await change(s.platform.db, specs[0]!.id as RunId, 'far away')
  assert.deepEqual(await look(s, ids), { wide: [true, true], narrow: [true, false] })
})

test('a turn that got the words of a sub-agent keeps them behind it when it is repeated, and when the chat of the sub-agent is deleted', async () => {
  const s = await bench()
  await s.write('projects', 'near', { name: 'Near' })
  const { main, subs, specs, wakes } = await family(s, 1, NEAR)
  await s.done(main)
  await s.done(specs[0]!, { text: 'Found it.' })
  await s.drain()
  const [first] = await wakes()
  await s.report(await s.works(first!.id), [{ type: 'failed', error: 'Broken' }])
  const again = await s.runs.rerun(s.me, first!.id, { requestId: 'again', startedBy: s.me })
  assert.match((await s.works(again.id)).prompt, /Found it\./)
  const ids = [main.id, first!.id, again.id]
  assert.deepEqual((await look(s, ids)).narrow, [true, true, true])
  await change(s.platform.db, specs[0]!.id as RunId, 'far away')
  assert.deepEqual((await look(s, ids)).narrow, [true, false, false])
  await s.write('agentSessions', subs[0]!.session, null)
  await s.drain()
  assert.deepEqual((await look(s, ids)).narrow, [true, false, false])
})

for (const when of ['in the same turn', 'after the turn ended'] as const) test(`a question to another chat opens to nobody by itself, and what got its answer ${when} is open in a narrower scope only while the asked chat is`, async () => {
  const s = await office()
  await s.write('projects', 'near', { name: 'Near' })
  const old = await oldChat(s, 'ses-prices00', undefined, NEAR)
  const main = await asker(s, NEAR)
  let copy
  let got: string = main.id
  if (when === 'in the same turn') copy = (await answer(s, main, 'chat-prices00', 'What does it cost?', 'It costs 700.')).copy
  else {
    const sent = question(s, main, 'chat-prices00')
    copy = await askRun(s)
    await leaves(sent)
    await s.done(main)
    await s.done(copy, { text: 'It costs 700.' })
    await s.drain()
    const [wake] = await wakesOf(s, main)
    assert.match(wake!.prompt, /It costs 700\./)
    got = wake!.id
  }
  const ids = [copy.id, old.id, got]
  assert.deepEqual(await look(s, ids), { wide: [false, true, true], narrow: [false, true, true] })
  await change(s.platform.db, old.id as RunId, 'far away')
  assert.deepEqual(await look(s, ids), { wide: [false, true, true], narrow: [false, false, false] })
})
