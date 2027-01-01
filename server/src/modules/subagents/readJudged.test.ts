import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import { marksOf } from '../runs/testing/turns.ts'
import { oldChat, send } from './testing/asks.ts'
import { open, type Now } from './testing/messagesNow.ts'
import { CHAT } from './testing/ownLine.ts'

const READ = 'ses-budget00'
const TURNS = 10

const carry = async (s: Now, session: string, from: RunId, message: string) => {
  const spec = await s.main({ sessionId: session, message, carries: [from] })
  await s.done(spec, { text: 'Done.' })
  return spec.id as RunId
}
const HOW: Record<string, (s: Now, old: RunId) => Promise<unknown>> = {
  'an earlier turn read': async s => {
    const first = await s.main({ sessionId: CHAT, message: 'Go' })
    assert.match((await send(s, first, 'read_chat', { chat: 'chat-budget00' }).told()).text, /700/)
    await s.done(first)
  },
  'this chat took over': (s, old) => carry(s, CHAT, old, 'Go'),
  'an earlier message quoted': async (s, old) => s.done(await s.main({ sessionId: CHAT, message: '> The budget is 700.\n\nGo', quote: [{ run: old, document: null }] })),
  'was taken over by the chat that this chat took over': async (s, old) => carry(s, CHAT, await carry(s, 'ses-between0', old, 'Go'), 'Go on'),
}

async function readChat(how = 'an earlier turn read') {
  const s = await open()
  s.platform.config.messagesNow = false
  const file = { name: 'plan.txt', body: new TextEncoder().encode('Words'), source: 'export', idempotencyKey: 'plan' } as const
  const ref = await s.files.put(s.me, { ...file, outside: false })
  await s.write('documents', 'PLAN', { title: 'Plan', body: 'x' })
  await s.write('projects', 'WORK', { name: 'Work' })
  await s.write('projects', 'THEIRS', { name: 'Theirs' })
  await s.write('issues', 'ITEM', { title: 'Item', description: 'x', project: null })
  await s.write('issues', 'IN', { title: 'In a project', description: 'x', project: 'THEIRS' })
  const old = await oldChat(s, READ, [['How much?', 'The budget is 700.']], { projectId: 'WORK', sources: ['PLAN', 'ITEM', 'IN'], inputs: [{ fileId: ref.id as FileId, path: 'inputs/plan.txt' }] })
  await HOW[how]!(s, old.id as RunId)
  const marks: Record<string, () => Promise<unknown>> = {
    document: () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['PLAN'])),
    issue: () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'issues', ['ITEM'])),
    'issue in a project': () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'issues', ['IN'])),
    project: () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'projects', ['WORK'])),
    file: () => s.files.put(s.me, { ...file, outside: true }),
  }
  return { s, marks }
}

const next = (s: Now, message = 'And now?') => s.runs.start(s.me, { sessionId: CHAT, requestId: message, message, startedBy: s.me })

async function taken(s: Now) {
  for (let i = 0; i < 4; i++) for (const command of await s.polls([])) if (command.type === 'run') return command.run
  return assert.fail('the computer took no turn')
}

for (const how of Object.keys(HOW)) for (const what of ['document', 'issue', 'issue in a project', 'project', 'file']) for (const when of ['before', 'after']) test(`a turn has no web when a ${what} of a chat that ${how} is marked ${when} the send`, async () => {
  const { s, marks } = await readChat(how)
  if (when === 'before') await marks[what]!()
  const sent = await next(s)
  assert.deepEqual([sent.mode, sent.web], when === 'before' ? ['outside', false] : ['work', true])
  if (when === 'after') await marks[what]!()
  const spec = await taken(s)
  assert.deepEqual([spec.id, spec.mode, spec.web], [sent.id, 'outside', false])
})

for (const [what, ask, collection, id] of [['the page', { documentId: 'PAGE' }, 'documents', 'PAGE'], ['the issue', { issueId: 'ISS' }, 'issues', 'ISS'], ['the project', { projectId: 'PRJ' }, 'projects', 'PRJ']] as const) test(`a send after ${what} of an earlier turn was marked goes out without the web`, async () => {
  const { s } = await readChat()
  await s.write('documents', 'PAGE', { title: 'Page', body: 'x' })
  await s.write('issues', 'ISS', { title: 'Offer', description: 'Own', project: null })
  await s.write('projects', 'PRJ', { name: 'Project' })
  const session = 'ses-page0000'
  await oldChat(s, session, [['Read it', 'Done']], ask)
  await s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, collection, [id]))
  const sent = await s.runs.start(s.me, { sessionId: session, requestId: 'next', message: 'And now?', startedBy: s.me })
  assert.deepEqual([sent.mode, sent.web], ['outside', false])
})

for (const how of Object.keys(HOW)) test(`with a chat that ${how}, the web stays over ${TURNS} turns`, async () => {
  const { s } = await readChat(how)
  for (let i = 0; i < TURNS; i++) {
    const sent = await next(s, `Part ${i}`)
    const spec = await taken(s)
    assert.deepEqual([spec.id, spec.mode, spec.web], [sent.id, 'work', true])
    await s.done(spec)
  }
})

test('a chat that took over another does not say that it read one', async () => {
  const { s } = await readChat('this chat took over')
  const runs = (await s.records.get(s.me, 'agentSessions', CHAT))!.data!['runs'] as { id: string }[]
  assert.deepEqual(runs.map(run => 'chats' in run), [false])
  const { saw, read } = await marksOf(s.platform.db, runs[0]!.id)
  assert.deepEqual([saw, read.length], [false, 1])
})

test('the send of a chat that read nothing asks for no records', async t => {
  const { s } = await readChat()
  await oldChat(s, 'ses-plain000', [['One', 'Two'], ['Three', 'Four']])
  const looks = t.mock.method(s.records, 'anyOutside')
  const sent = await s.runs.start(s.me, { sessionId: 'ses-plain000', requestId: 'plain', message: 'Five', startedBy: s.me })
  assert.deepEqual([sent.mode, sent.web, looks.mock.callCount()], ['work', true, 0])
})
