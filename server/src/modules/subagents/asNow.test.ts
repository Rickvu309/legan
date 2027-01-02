import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { leaveOut } from '../runs/testing/turns.ts'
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

const markWork = (s: Awaited<ReturnType<typeof office>>) => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'projects', ['WORK']))

for (const at of [1, 2, 3]) test(`every way to read and find a chat of three turns goes by what is known now of the project in turn ${at}`, async () => {
  const s = await office()
  await s.write('projects', 'WORK', { name: 'Work' })
  for (const i of [1, 2, 3]) await oldChat(s, 'ses-budget00', [[`Budget ${i}?`, `Budget part ${i} is 700.`]], i === at ? { projectId: 'WORK' } : {})
  const main = await asker(s)
  const says = async (tool: string, input: object) => (await send(s, main, tool, input).told()).text
  const ways = [{}, { turn: 1 }, { turn: 2 }, { turn: 3 }, { before: 2 }, { before: 3 }, { words: 'budget 1' }, { words: 'nothing like it' }, { turn: 1, from: 3 }]
  for (const way of ways) assert.match(await says('read_chat', { chat: BUDGET, ...way }), /udget/, JSON.stringify(way))
  await markWork(s)
  for (const way of ways) assert.doesNotMatch(await says('read_chat', { chat: BUDGET, ...way }), /700/, JSON.stringify(way))
  for (const words of ['', 'budget', 'part 1', 'part 3', 'budget 2', BUDGET]) {
    const text = await says('find_chats', { words })
    assert.match(text, /You get only this line/, words)
    assert.doesNotMatch(text, /700/, words)
  }
})

const LEFT_OUT: Record<string, { fails?: true; tool: string; input: object }> = {
  'a hit in it': { tool: 'find_chats', input: { words: 'alpha' } },
  'the earlier answer': { fails: true, tool: 'find_chats', input: { words: 'budget two' } },
  'a page with it': { tool: 'read_chat', input: { chat: BUDGET, turn: 1 } },
}
for (const [what, { fails, tool, input }] of Object.entries(LEFT_OUT)) test(`a turn that the last one left out goes by what is known now too: ${what}`, async () => {
  const s = await office()
  const file = { name: 'plan.txt', body: new TextEncoder().encode('Words'), source: 'export', idempotencyKey: 'plan' } as const
  const { id } = await s.files.put(s.me, { ...file, outside: false })
  const first = await oldChat(s, 'ses-budget00', [['Budget one?', 'Alpha is 700.']], { inputs: [{ fileId: id as FileId, path: 'inputs/plan.txt' }] })
  const last = await s.main({ sessionId: 'ses-budget00', message: 'Budget two?' })
  await s.report(last, [fails ? { type: 'failed', error: 'It ended.' } : { type: 'done', text: 'Beta is 900.' }])
  await leaveOut(s.platform.db, last.id, first.id)
  const main = await asker(s)
  const says = async () => (await send(s, main, tool, input).told()).text
  assert.match(await says(), /Alpha is 700/)
  await s.files.put(s.me, { ...file, outside: true })
  assert.doesNotMatch(await says(), /700/)
})
