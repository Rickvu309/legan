import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearMarks, marksOf } from '../runs/testing/turns.ts'
import { oldChat, send } from './testing/asks.ts'
import { nowScene } from './testing/nowToSub.ts'

const AGAIN = 'In euros'

async function begun({ read, marked, after }: { read: boolean; marked: boolean; after?: string }) {
  const c = await nowScene({
    document: 'PLAN', more: { requestId: 'yes' },
    before: async s => {
      s.runs.material(async (_tx, run) => (run.requestId === 'yes' ? { text: 'Notes', given: ['PLAN'], watched: read ? [] : ['PLAN'] } : null))
      if (after) await oldChat(s, after, [['How much?', 'The budget is 700.']], { sources: ['PLAN'] })
      if (marked) await s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['PLAN']))
    },
  })
  const mark = () => c.s.platform.db.tx(tx => c.s.records.markInPlace(tx, c.s.me, 'documents', ['PLAN']))
  const kinds = async () => (await marksOf(c.s.platform.db, c.spec.id)).kinds['PLAN']
  return { ...c, mark, kinds }
}

for (const isFresh of [false, true]) test(`a message of a chat that began with a yes next to marked work reaches its working sub-agent${isFresh ? ' that has no list yet, and the next turn keeps the web' : ''}`, async () => {
  const c = await begun({ read: false, marked: true })
  assert.deepEqual([c.main.mode, c.main.web, c.spec.mode, c.spec.web], ['work', true, 'work', true])
  if (isFresh) await clearMarks(c.s.platform.db, c.spec.id)
  const { text, isError } = await c.says(AGAIN)
  assert.ok(!isError, text)
  assert.match(text, /has your message and reads it/)
  assert.deepEqual([(await c.gets(c.spec)).length, await c.states()], [1, ['handed']])
  assert.deepEqual(await c.kinds(), ['documents', 'watched'])
  const next = await c.nextTurn()
  assert.deepEqual([next.mode, next.web], ['work', true])
})

test('a message waits when a document that the chat was given is marked while the sub-agent works', async () => {
  const c = await begun({ read: true, marked: false })
  assert.deepEqual([c.spec.mode, c.spec.web], ['work', true])
  await c.mark()
  await c.says(AGAIN)
  assert.deepEqual([await c.gets(c.spec), await c.states()], [[], ['waiting']])
})

test('a document that a chat reads after it only heard of it counts as read in the sub-agent from its next message on', async () => {
  const c = await begun({ read: false, marked: false, after: 'ses-budget00' })
  assert.deepEqual(await c.kinds(), ['documents', 'watched'])
  assert.match((await send(c.s, c.main, 'read_chat', { chat: 'chat-budget00' }).told()).text, /700/)
  await c.says(AGAIN)
  assert.deepEqual([(await c.gets(c.spec)).length, await c.kinds()], [1, ['documents']])
  await c.mark()
  await c.says('And in dollars')
  assert.deepEqual([await c.gets(c.spec), await c.states()], [[], ['handed', 'waiting']])
})
