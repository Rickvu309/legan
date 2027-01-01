import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { asker, askRun, office, oldChat, question, send } from './testing/asks.ts'

const BUDGET = 'chat-budget00'
const SAYS = 'The budget is 700.'
const LINKS = ['document', 'project', 'file'] as const

async function scene(link: typeof LINKS[number], deep = false) {
  const s = await office()
  const file = { name: 'plan.txt', body: new TextEncoder().encode('Words'), source: 'export', idempotencyKey: 'plan' } as const
  const { id } = await s.files.put(s.me, { ...file, outside: false })
  await s.write('documents', 'PLAN', { title: 'Plan', body: 'x' })
  await s.write('projects', 'WORK', { name: 'Work' })
  const more = { document: { sources: ['PLAN'] }, project: { projectId: 'WORK' }, file: { inputs: [{ fileId: id as FileId, path: 'inputs/plan.txt' }] } }[link]
  if (deep) {
    await oldChat(s, 'ses-first000', [['Look at it', 'Seen.']], more)
    const reader = await asker(s, { sessionId: 'ses-budget00', message: 'How much?' })
    assert.ok(!(await send(s, reader, 'read_chat', { chat: 'chat-first000' }).told()).isError)
    await s.done(reader, { text: SAYS })
  } else await oldChat(s, 'ses-budget00', [['How much?', SAYS]], more)
  const mark = {
    document: () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['PLAN'])),
    project: () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'projects', ['WORK'])),
    file: () => s.files.put(s.me, { ...file, outside: true }),
  }[link]
  return { s, mark }
}

const READS = { read_chat: { chat: BUDGET }, find_chats: { words: 'budget' } } as const

for (const link of LINKS) for (const deep of [false, true]) test(`reading and finding go by what is known now of a ${link} that ${deep ? 'a chat behind it' : 'the chat'} used`, async () => {
  const { s, mark } = await scene(link, deep)
  const main = await asker(s)
  assert.deepEqual([main.mode, main.web], ['work', true])
  for (const [tool, input] of Object.entries(READS)) assert.match((await send(s, main, tool, input).told()).text, /700/, tool)
  await mark()
  for (const [tool, input] of Object.entries(READS)) {
    const { text } = await send(s, main, tool, input).told()
    assert.match(text, /You get only this line/, tool)
    assert.doesNotMatch(text, /700/, tool)
  }
})

for (const link of LINKS) for (const isMarked of [false, true]) test(`an answer goes by what is known of a ${link} when it comes${isMarked ? '' : ', and a clean one comes at once'}`, async () => {
  const { s, mark } = await scene(link)
  const main = await asker(s)
  const reply = question(s, main, BUDGET).told()
  const copy = await Promise.race([askRun(s), reply.then(({ text }) => assert.fail(text))])
  if (isMarked) await mark()
  await s.done(copy, { text: 'It says 700.' })
  assert.equal(/It says 700/.test((await reply).text), !isMarked)
})
