import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { addGiven, marksOf } from '../runs/testing/turns.ts'
import { oldChat, send } from './testing/asks.ts'
import { open, type Now } from './testing/messagesNow.ts'
import { CHAT } from './testing/ownLine.ts'

const OLD = 'ses-budget00'
const WORDS = '> The budget is 700.\n\nIs this right?'

const quoting = (...runs: readonly (string | null)[]) => ({ message: WORDS, quote: runs.map(run => ({ run, document: null })) })

async function quiet() {
  const s = await open()
  s.platform.config.messagesNow = false
  return s
}

const HELD: Record<string, (s: Now) => Promise<string>> = {
  'a turn with a document from someone else': async s => {
    await s.write('documents', 'MAIL', { title: 'Mail', body: 'x', outside: true })
    return (await oldChat(s, OLD, undefined, { sources: ['MAIL'] })).id
  },
  'a turn that holds text from someone else': async s => (await oldChat(s, OLD, undefined, { quoted: [[0, 4]], issueId: 'OUT' })).id,
  'a later turn of a chat that is held to its folder': async s => {
    await s.write('documents', 'MAIL', { title: 'Mail', body: 'x', outside: true })
    await oldChat(s, OLD, undefined, { sources: ['MAIL'] })
    return (await oldChat(s, OLD, [['And now?', 'The same.']])).id
  },
}
for (const [what, quoted] of Object.entries(HELD)) test(`a message that quotes ${what} has no web and stays in its folder, and so do the messages after it`, async () => {
  const s = await quiet()
  await s.write('issues', 'OUT', { title: 'Mail', description: 'x', project: null, outside: true })
  const run = await quoted(s)
  const first = await s.main({ sessionId: CHAT, ...quoting(run) })
  await s.done(first)
  const next = await s.main({ sessionId: CHAT, message: 'And now?' })
  assert.deepEqual([first, next].map(({ mode, web }) => [mode, web]), [['outside', false], ['outside', false]])
})

test('a quote notes the turn it is from and what that turn had noted, and no other turn of that chat', async () => {
  const s = await quiet()
  const read = await oldChat(s, 'ses-prices00', [['And the price?', 'It is 900.']])
  const before = await oldChat(s, OLD)
  const reader = await s.main({ sessionId: OLD, message: 'Look' })
  assert.match((await send(s, reader, 'read_chat', { chat: 'chat-prices00' }).told()).text, /900/)
  await s.done(reader)
  const later = await oldChat(s, OLD, [['And then?', 'Nothing.']])
  const { read: noted } = await marksOf(s.platform.db, (await s.main({ sessionId: CHAT, ...quoting(reader.id) })).id)
  assert.deepEqual(noted, [read.id, reader.id].toSorted())
  assert.ok(![before.id, later.id].some(id => noted.includes(id)))
})

test('a quote inside one chat, and one of a turn that the person can’t name, note nothing', async () => {
  const s = await quiet()
  const own = await oldChat(s, CHAT)
  const spec = await s.main({ sessionId: CHAT, ...quoting(own.id, 'run_01JZZZZZZZZZZZZZZZZZZZZZZZ', null) })
  assert.deepEqual([spec.mode, spec.web, (await marksOf(s.platform.db, spec.id)).read], ['work', true, []])
})

test('a quote does not make the page say that the chat read another one', async () => {
  const s = await quiet()
  const spec = await s.main({ sessionId: CHAT, ...quoting((await oldChat(s, OLD)).id) })
  const [run] = (await s.records.get(s.me, 'agentSessions', CHAT))!.data!['runs'] as object[]
  assert.deepEqual(['chats' in run!, (await marksOf(s.platform.db, spec.id)).saw, spec.web], [false, false, true])
})

for (const agent of ['codex', 'grok'] as const) test(`${agent} gets the same answer for a quote of text from someone else as for a document from someone else`, async () => {
  const s = await quiet()
  await s.write('documents', 'MAIL', { title: 'Mail', body: 'x', outside: true })
  const old = await oldChat(s, OLD, undefined, { sources: ['MAIL'] })
  const pick = { agent, chosen: true as const }
  const ends = async (sessionId: string, more: object) => {
    const { id } = await s.runs.start(s.me, { sessionId, requestId: sessionId, message: 'Go', startedBy: s.me, pick, ...more })
    const { state, reason, error } = (await s.runs.get(s.me, id))!
    return { state, reason, error }
  }
  const [quote, document] = [await ends(CHAT, quoting(old.id)), await ends('ses-mail0000', { sources: ['MAIL'] })]
  assert.deepEqual(quote, document)
  assert.equal(quote.state, 'failed')
  assert.match(quote.error!, /^This work includes a file or text from someone else.* Choose Claude Code/)
})

test('a message with a quote waits while the chat works, and then starts held to its folder', async () => {
  const s = await open()
  await s.write('documents', 'MAIL', { title: 'Mail', body: 'x', outside: true })
  const old = await oldChat(s, OLD, undefined, { sources: ['MAIL'] })
  const spec = await s.begin()
  const { state, notNow } = await s.writes(WORDS, { quote: [{ run: old.id }] })
  assert.deepEqual([state, notNow, await s.gets(spec)], ['waiting', 'quote', []])
  await s.says(spec, { type: 'done', text: 'Done.' })
  await s.platform.outbox.drain()
  const started = (await s.polls([])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.deepEqual(started.map(({ sessionId, mode, web }) => [sessionId, mode, web]), [[CHAT, 'outside', false]])
})

for (const how of ['quotes', 'takes over'] as const) test(`a waiting message that ${how} a chat keeps what it notes of that chat when records of it are deleted`, async () => {
  const s = await quiet()
  for (const id of ['PLAN', 'OWN', 'LISTED']) await s.write('documents', id, { title: id, body: 'x' })
  await s.write('issues', 'BOTH', { title: 'Both', description: 'x', project: null })
  const old = await oldChat(s, OLD, undefined, { sources: ['PLAN', 'BOTH'] })
  await addGiven(s.platform.db, old.id, 'LISTED', 'watched')
  const { id } = await s.runs.start(s.me, { sessionId: CHAT, requestId: 'waits', message: WORDS, startedBy: s.me, sources: ['OWN', 'BOTH'], ...(how === 'quotes' ? { quote: [{ run: old.id, document: null }] } : { carries: [old.id as RunId] }) })
  const noted = async () => (await marksOf(s.platform.db, id)).kinds
  const kept = { PLAN: ['documents'], LISTED: ['documents', 'watched'] }
  assert.deepEqual(await noted(), { ...kept, OWN: ['documents'], BOTH: ['issues'] })
  await s.write('documents', 'OWN', null)
  await s.write('issues', 'BOTH', null)
  const taken: string[] = []
  for (let i = 0; i < 4 && !taken.length; i++) taken.push(...(await s.poll(s.desk)).map(spec => spec.id))
  assert.deepEqual([taken, await noted()], [[id], kept])
})

test('the answer about where a message would run counts the quote too', async () => {
  const s = await quiet()
  await s.write('documents', 'MAIL', { title: 'Mail', body: 'x', outside: true })
  const old = await oldChat(s, OLD, undefined, { sources: ['MAIL'] })
  const chosen = async (more: object) => (await s.runs.resolve(s.me, { kind: 'chat', pick: { agent: 'codex', chosen: true }, ...more }, { person: s.me }))
  assert.deepEqual(await chosen({ quote: [{ run: old.id, document: null }] }), await chosen({ sources: ['MAIL'] }))
  assert.notDeepEqual(await chosen({}), await chosen({ sources: ['MAIL'] }))
})

for (const heading of ['', '> **Legan**\n']) test(`a quote ${heading ? 'with' : 'without'} its heading counts again when the turn is tried again, and so does a deletion behind it`, async () => {
  const s = await quiet()
  const gone = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(run => gone.has(run))))
  const old = await oldChat(s, OLD)
  const first = await s.main({ sessionId: CHAT, ...quoting(old.id), message: heading + WORDS })
  await s.report(first, [{ type: 'failed', error: 'It ended.' }])
  const { id } = await s.runs.rerun(s.me, first.id as RunId, { requestId: 'again', startedBy: s.me })
  assert.deepEqual((await marksOf(s.platform.db, id)).read, [old.id])
  await s.done(await s.works(id), { text: 'So it is 700.' })
  gone.add(old.id)
  const next = await s.main({ sessionId: CHAT, message: 'Next' })
  assert.match(next.prompt, /Next/)
  assert.doesNotMatch(next.prompt, /So it is 700/)
})
