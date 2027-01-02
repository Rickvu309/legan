import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answer, asker, office } from './testing/asks.ts'

for (const read of [false, true]) test(`a question to a chat that ${read ? 'read' : 'only heard of'} marked work is ${read ? 'held to its folder, and the chat that asked loses the web' : 'asked as before, and the chat that asked keeps the web'}`, async () => {
  const s = await office()
  s.runs.material(async (_tx, run) => (run.requestId === 'yes' ? { text: 'Notes', given: ['PLAN'], watched: read ? [] : ['PLAN'] } : null))
  await s.write('documents', 'PLAN', { title: 'Plan', body: 'x' })
  await s.runs.start(s.me, { sessionId: 'ses-prices00', requestId: 'yes', message: 'How much is it?', startedBy: s.me })
  const [old] = await s.poll(s.desk)
  assert.ok(old)
  await s.done(old, { text: 'It costs 700.' })
  await s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['PLAN']))
  const main = await asker(s, { message: 'Compare the prices' })
  const { copy } = await answer(s, main, 'chat-prices00', 'What does it cost?', 'It costs 700, plus tax.')
  assert.equal(copy.mode, read ? 'outside' : 'work')
  await s.done(main)
  await s.drain()
  const next = await s.main({ sessionId: main.sessionId, message: 'And now?' })
  assert.deepEqual([next.mode, next.web], read ? ['outside', false] : ['work', true])
})
