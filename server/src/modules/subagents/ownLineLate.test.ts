import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { readAt, WRITES_LINE } from '../runs/testing/turns.ts'
import { signIn } from './testing/bench.ts'
import { open } from './testing/messagesNow.ts'
import { beside, deadlocksIn, meetAtWrite } from './testing/sideBySide.ts'

async function late() {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  assert.ok(one)
  await s.says(spec, s.about(one, 'taken'))
  const taken = s.platform.clock.now().toISOString()
  await s.loses()
  const next = (await s.send('Go on')).run!.id as RunId
  await s.works(next)
  const report = async () => s.tell(spec, [{ type: 'done', text: 'Late', messages: { read: [one], unread: [], unclear: [] } }])
  return { s, one, next, taken, report }
}

for (const action of ['stop', 'send']) test('a late report and ' + action + ' on another server both finish', async t => {
  const { s, one, next, report } = await late()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const dead = deadlocksIn(s, other)
  s.platform.clock.advance(1000)
  const [answered, state] = await meetAtWrite(s, WRITES_LINE, report, async () =>
    action === 'stop' ? (await other.runs.stop(s.me, next))?.state : (await s.press('send', one, other)).state)
  assert.deepEqual([dead, answered.status, state, await s.rows()], [[], 200, action === 'stop' ? 'stopping' : 'read', ['One read']])
})

test('a late report keeps the time the computer took the message across a Stop', async () => {
  const { s, one, next, taken, report } = await late()
  const before = (await s.line())[0]!
  s.platform.clock.advance(60_000)
  await s.runs.stop(s.me, next)
  const after = (await s.line())[0]!
  assert.equal(after.state, 'unclear')
  assert.ok(after.revision! > before.revision!)
  s.platform.clock.advance(60_000)
  assert.equal((await report()).status, 200)
  assert.equal(await readAt(s.platform.db, one), taken)
})

test('a late report keeps the time the computer took the message across a price warning', async () => {
  const { s, one, next, taken, report } = await late()
  await s.poll(s.desk, { accounts: [signIn('claude', { address: { host: 'ai.example.net', custom: false } })], running: [next] })
  const warning = await s.press('send', one)
  assert.deepEqual([warning.state, warning.reason], ['unclear', 'costs_now'])
  const reload = await s.press('send', one)
  assert.ok(reload.revision! > warning.revision!)
  assert.equal((await report()).status, 200)
  assert.equal(await readAt(s.platform.db, one), taken)
})
