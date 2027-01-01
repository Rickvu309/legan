import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { oldChat, send } from './testing/asks.ts'
import { open, type Now } from './testing/messagesNow.ts'
import { CHAT } from './testing/ownLine.ts'

const READ = 'ses-budget00'
const TURNS = 10

async function readChat() {
  const s = await open()
  s.platform.config.messagesNow = false
  const file = { name: 'plan.txt', body: new TextEncoder().encode('Words'), source: 'export', idempotencyKey: 'plan' } as const
  const ref = await s.files.put(s.me, { ...file, outside: false })
  await s.write('documents', 'PLAN', { title: 'Plan', body: 'x' })
  await s.write('projects', 'WORK', { name: 'Work' })
  await oldChat(s, READ, [['How much?', 'The budget is 700.']], { projectId: 'WORK', sources: ['PLAN'], inputs: [{ fileId: ref.id as FileId, path: 'inputs/plan.txt' }] })
  const first = await s.main({ sessionId: CHAT, message: 'Go' })
  assert.match((await send(s, first, 'read_chat', { chat: 'chat-budget00' }).told()).text, /700/)
  await s.done(first)
  const marks: Record<string, () => Promise<unknown>> = {
    document: () => s.platform.db.tx(tx => s.records.markInPlace(tx, s.me, 'documents', ['PLAN'])),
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

for (const what of ['document', 'project', 'file']) for (const when of ['before', 'after']) test(`a turn has no web when a ${what} of a chat that an earlier turn read is marked ${when} the send`, async () => {
  const { s, marks } = await readChat()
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

test(`a chat that read a chat of the person keeps the web over ${TURNS} turns`, async () => {
  const { s } = await readChat()
  for (let i = 0; i < TURNS; i++) {
    const sent = await next(s, `Part ${i}`)
    const spec = await taken(s)
    assert.deepEqual([spec.id, spec.mode, spec.web], [sent.id, 'work', true])
    await s.done(spec)
  }
})

test('the send of a chat that read nothing asks for no records', async t => {
  const { s } = await readChat()
  await oldChat(s, 'ses-plain000', [['One', 'Two'], ['Three', 'Four']])
  const looks = t.mock.method(s.records, 'anyOutside')
  const sent = await s.runs.start(s.me, { sessionId: 'ses-plain000', requestId: 'plain', message: 'Five', startedBy: s.me })
  assert.deepEqual([sent.mode, sent.web, looks.mock.callCount()], ['work', true, 0])
})
