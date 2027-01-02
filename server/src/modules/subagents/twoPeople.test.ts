import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { newId, type AccountId, type RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { setStarter } from '../runs/testing/kept.ts'
import { createKeys } from './keys.ts'
import { createAi } from './ai.ts'
import { createStore } from './store.ts'
import { createWakeUp } from './wake.ts'
import { asksOf, leaves, question, wakesOf } from './testing/asks.ts'
import { copyOf } from './testing/reviews.ts'
import { calm, PRICES, workplace } from './testing/work.ts'
import { studio } from './testing/studio.ts'

type Studio = Awaited<ReturnType<typeof studio>>

const SETTINGS = [{ agent: 'claude', models: {} }, { agent: 'claude', models: {}, otherChats: 'named' }] as const

async function answersFor(s: Studio, spec: RunSpec, session: string) {
  const chat = `chat-${session.slice(4)}`
  const words = [chat, `@${chat}`, session, `https://legan.example/studio/work/${session}`, 'zebra salary', 'zebra title', '900']
  const texts = [
    ...await Promise.all(words.map(text => s.use(spec, 'find_chats', { words: text }))),
    ...await Promise.all([{}, { words: 'zebra' }, { turn: 1 }, { before: 2 }, { turn: 1, from: 0 }].map(more => s.use(spec, 'read_chat', { chat, ...more }))),
    await s.use(spec, 'find_chats', {}),
  ]
  return texts.map(text => text.replaceAll(/chat-(?:theirs00|neverwas)/g, 'X'))
}

async function looks(s: Studio, name: string) {
  for (const [n, setting] of SETTINGS.entries()) {
    await s.change('settings', 'computer', 'put', { ...setting })
    const spec = await s.begin(`ses-look${n}00${name.slice(0, 1)}`, 'Use @chat-theirs00 and @chat-neverwas')
    const lines = [...spec.prompt.matchAll(/^chat-(?:theirs00|neverwas): (.*)$/gm)].map(found => found[1])
    assert.deepEqual(lines, Array(2).fill('the person has no chat with this name.'), name)
    const [theirs, never] = [await answersFor(s, spec, 'ses-theirs00'), await answersFor(s, spec, 'ses-neverwas')]
    assert.deepEqual(theirs, never, name)
    assert.doesNotMatch([spec.prompt, ...theirs].join('\n'), /900|salary|Zebra title/, name)
    await s.end(spec, 'Done.')
  }
}

test('a chat of someone else in the workspace is answered like one that never was, also on a shared issue and after they left', async () => {
  const s = await studio()
  await s.change('teams', 'all', 'put', { name: 'All', access: 'open', members: [] })
  await s.change('issues', 'PAY-1', 'put', { title: 'Pay', description: 'x', project: null, team: 'all' })
  const spec = await s.beginTheirs('ses-theirs00', 'Zebra salary', { issueId: 'PAY-1', title: 'Zebra title' })
  await s.end(spec, 'It is 900.', s.theirs)
  const onIssue = await s.app.request(`/api/runs/${spec.id}`, { headers: { ...s.browser.headers, 'x-legan-workspace': s.me } })
  assert.match(await onIssue.text(), /It is 900/, 'the owner reads it on the shared issue')
  await looks(s, 'both here')
  await s.leave()
  await looks(s, 'left')
  await s.join()
  await looks(s, 'returned')
})

test('a chat in which someone else wrote too is not a chat of the person', async () => {
  const s = await studio()
  await s.chat('ses-mixed000', [['Zebra one', 'First.'], ['Zebra two', 'It is 900.']])
  await s.chat('ses-alone000', [['Zebra three', 'Third.']])
  const spec = await s.begin('ses-reader00', 'Go')
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-mixed000' }), /900/)
  const [, second] = (await s.records.get(s.me, 'agentSessions', 'ses-mixed000'))!.data!['runs'] as readonly { id: string }[]
  await setStarter(s.platform.db, s.me, s.member.accountId, { id: second!.id as RunId })
  assert.match(await s.use(spec, 'read_chat', { chat: 'chat-mixed000' }), /no chat named/)
  assert.match(await s.use(spec, 'find_chats', { words: 'zebra' }), /^1 chat, [^]*Zebra three/)
})

test('a name that someone else wrote in a chat of the person does not count', async () => {
  const s = await studio()
  await s.change('settings', 'computer', 'put', { ...SETTINGS[1] })
  await s.chat('ses-secret00', [['Zebra pay', 'It is 900.']])
  await s.chat('ses-main0000', [['Use @chat-secret00', 'Yes.']])
  const spec = await s.begin('ses-main0000', 'Go on')
  const read = () => s.use(spec, 'read_chat', { chat: 'chat-secret00' })
  assert.match(await read(), /900/)
  const [first] = (await s.records.get(s.me, 'agentSessions', 'ses-main0000'))!.data!['runs'] as readonly { id: string }[]
  await setStarter(s.platform.db, s.me, s.member.accountId, { id: first!.id as RunId })
  assert.match(await read(), /only the chats that they name with @/)
})

test('an invited person has no tools, no text of a named chat and no sub-agent, and no chat of the owner', async () => {
  const s = await studio()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  await s.chat('ses-mine0000', [['Zebra salary', 'It is 900.']], { title: 'Zebra title' })
  await s.chatTheirs('ses-own00000', 'Zebra lunch', 'Soup.')
  const plain = await s.beginTheirs('ses-asks0000', 'Go')
  assert.equal(plain.tools ?? null, null)
  await s.end(plain, 'Yes.', s.theirs)
  const spec = await s.beginTheirs('ses-asks0001', 'Use @chat-mine0000 and @chat-own00000')
  assert.equal(spec.tools ?? null, null)
  assert.doesNotMatch(spec.prompt, /900|Soup|no chat with this name|other chats of the person/)
  const answer = await s.subagents.start(s.me, { run: spec.id as never, key: 'k', title: 'Part', task: 'Do it' })
  assert.deepEqual([answer.ok, !answer.ok && answer.reason], [false, 'not_here'])

  const mine = await s.begin('ses-reader00', 'Go')
  assert.ok(mine.tools)
  const token = 'subs_made'
  await s.platform.db.tx(tx => createKeys(s.platform).keep(tx, { runId: spec.id as never, workspace: s.me, person: s.member.accountId, session: spec.sessionId, outside: false, starts: true }, createHash('sha256').update(token).digest('hex')))
  const ask = async (key: string, method = 'tools/list', params: object = {}) => {
    const res = await s.app.request(mine.tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    return [res.status, await res.text()]
  }
  assert.deepEqual(await ask(token), await ask('subs_never'))
  const calls = {
    start_subagent: { subagents: [{ key: 'one', title: 'Part', task: 'Read it' }] }, check_subagents: {}, stop_subagent: { chat: 'A1' }, message_chat: { messages: [{ chat: 'A1', message: 'Go on' }] }, list_computers: {}, suggest_move: { computer: 'Desk' },
  }
  for (const [name, input] of Object.entries(calls)) {
    assert.ok(mine.tools.allow.includes(`mcp__legan__${name}`), name)
    const [status, text] = await ask(token, 'tools/call', { name, arguments: input })
    assert.deepEqual([status, /tools_closed/.test(String(text))], [401, true], name)
  }
  assert.equal((await ask(mine.tools.token))[0], 200)
})

test('a chat whose document is closed to the person is not found or read, and neither is a chat that read it', async () => {
  const s = await studio()
  const document = async (visibility: string) => {
    const base = await s.records.get(s.me, 'documents', 'paper')
    await s.change('documents', 'paper', base ? 'patch' : 'put', base ? { visibility } : { title: 'Paper', body: [], owner: s.member.accountId, visibility, draft: false, access: [] })
  }
  await document('Workspace')
  await s.chat('ses-paper000', [['Zebra paper', 'It says 900.']], { sources: ['paper'] })
  const reader = await s.begin('ses-readit00', 'Read it')
  assert.match(await s.use(reader, 'read_chat', { chat: 'chat-paper000' }), /900/)
  await s.end(reader, 'Zebra has 900.')
  await s.chat('ses-lunch000', [['Zebra lunch', 'Soup.']])
  const seen = async (session: string) => {
    const spec = await s.begin(session, 'Use @chat-paper000 and @chat-readit00')
    const texts = [spec.prompt, await s.use(spec, 'find_chats', { words: 'zebra' }), await s.use(spec, 'read_chat', { chat: 'chat-paper000' }), await s.use(spec, 'read_chat', { chat: 'chat-readit00' })]
    await s.end(spec, 'Done.')
    return texts
  }
  for (const text of await seen('ses-before00')) assert.match(text, /900/)
  await document('Restricted')
  const texts = await seen('ses-after000')
  for (const text of texts) assert.doesNotMatch(text, /900/)
  assert.match(texts[1]!, /Zebra lunch/)
  assert.match(texts[2]!, /no chat named chat-paper000/)
  assert.match(texts[3]!, /no chat named chat-readit00/)
  await document('Workspace')
  for (const text of await seen('ses-again000')) assert.match(text, /900/)
})

for (const isAsking of [true, false]) test(`a question that is open while the chat that asked goes to another person brings no answer there, ${isAsking ? 'while its call still waits' : 'after the turn has ended'}`, async () => {
  const { s, main } = await workplace()
  const other = newId('acct') as AccountId
  const sent = question(s, main, PRICES)
  const copy = await copyOf(s)
  if (!isAsking) {
    await leaves(sent)
    await s.done(main)
  }
  await setStarter(s.platform.db, s.me, other, { id: main.id as RunId })
  await s.done(copy, { text: 'SECRET-700' })
  if (isAsking) {
    const res = await sent.response
    assert.doesNotMatch(await res.text(), /SECRET-700/)
    await s.done(main)
  }
  await calm(s)
  assert.deepEqual(await wakesOf(s, main), [])
  const { brings } = createWakeUp({ ...s, ai: createAi(s), store: createStore(s.platform), askAgain: async () => {}, endNotTaken: async () => {}, endOver: async () => {}, mayRead: async () => {}, building: () => ({ items: async () => [], textOf: async () => null }) })
  const found = await s.platform.db.tx(tx => brings.ready({ accountId: s.me, sessionId: main.sessionId, person: other, documentId: null, repeats: null }, 'all', tx))
  assert.deepEqual([found?.carries, JSON.stringify(found).includes('SECRET-700')], [[], false])
  assert.equal((await asksOf(s, main)).length, 1)
})
