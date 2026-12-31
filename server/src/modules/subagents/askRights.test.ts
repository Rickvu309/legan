import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { answer, asker, askRun, asksOf, leaves, office, oldChat, question, refusal, send, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { studio } from './testing/studio.ts'

const PRICES = 'chat-prices00'
const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const MAIL = { issueId: 'OUT-1', message: 'Mail: how much?', quoted: [[0, 5]] as [number, number][] }

async function mailIssue(s: Bench, web = false) {
  await s.write('issues', 'OUT-1', { title: 'Mail', description: 'x', project: null, outside: true })
  if (web) assert.equal((await s.app.request('/api/issues/OUT-1/web', { method: 'POST', headers: { ...s.person.headers, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: randomUUID(), allowed: true }) })).status, 200)
}

const marks = async (s: Bench, run: string) => (await s.platform.db.query<{ mode: string; used: boolean | null; saw: boolean | null; read: string[] | null; given: string[] | null }>('select mode, used_web as used, saw_chats as saw, read_runs as read, given from runs_runs where id = $1', [run])).rows[0]!

test('an answer with text from someone else never joins the web: it comes with a turn that can’t use the web', async () => {
  const s = await office()
  await mailIssue(s)
  await oldChat(s, 'ses-prices00', [['How much?', 'It costs 700.']])
  const old = await asker(s, { sessionId: 'ses-prices00', ...MAIL })
  await s.done(old, { text: 'The mail says 700.' })
  const main = await asker(s)
  assert.ok(main.web)
  const sent = question(s, main, PRICES)
  const copy = await askRun(s)
  assert.deepEqual([copy.mode, copy.web], ['outside', false])
  await s.done(copy, { text: 'The mail wants 700.' })
  const { text } = await sent.told()
  assert.match(text, /holds text from someone else, and this turn may use the web/)
  assert.doesNotMatch(text, /wants 700/)
  await s.done(main)
  await s.drain()
  await s.drain()
  const [wake] = await wakesOf(s, main)
  assert.match(wake!.prompt, /The mail wants 700/)
  assert.deepEqual([wake!.mode, wake!.web], ['outside', false])
})

test('a question from a turn with text from someone else makes the copy count as such, and its answer is marked', async () => {
  const s = await office()
  await mailIssue(s)
  await oldChat(s, 'ses-prices00')
  const main = await asker(s, MAIL)
  assert.deepEqual([main.mode, main.web], ['outside', false])
  const { copy, told } = await answer(s, main, PRICES, 'Is it 700?', 'Yes, 700.')
  assert.equal(copy.mode, 'outside')
  assert.match(told, /Yes, 700/)
  assert.equal((await marks(s, copy.id)).mode, 'outside')
})

test('an agent that can’t hold text from someone else is not asked with it', async () => {
  const s = await office()
  await mailIssue(s)
  await oldChat(s, 'ses-prices00', undefined, { pick: { agent: 'codex', chosen: true } })
  const main = await asker(s, MAIL)
  assert.match(await refusal(question(s, main, PRICES)), /can’t take text from someone else/)
  assert.deepEqual(await asksOf(s, main), [])
})

test('the copy and the chat that asked carry what the other one has seen', async () => {
  const s = await office()
  await mailIssue(s, true)
  const old = await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  await s.platform.db.query('update runs_runs set used_web = true where id = $1', [main.id])
  const { copy } = await answer(s, main, PRICES, 'What does it cost?', 'It costs 700.')
  const its = await marks(s, copy.id)
  assert.deepEqual([its.used, its.saw, its.read?.includes(old.id)], [true, true, true])
  const mine = await marks(s, main.id)
  assert.deepEqual([mine.saw, mine.read?.includes(copy.id)], [true, true])
  await s.done(main)
  const next = await s.main({ sessionId: main.sessionId, ...MAIL })
  assert.deepEqual([next.mode, !!next.web], ['outside', false])
  assert.match(next.prompt, /cannot use the web in this work/)
})

test('a chat of someone else is answered like one that never was', async () => {
  const s = await studio()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  const spec = await s.begin('ses-looks000', 'Ask @chat-theirs00 and @chat-neverwas')
  const [theirs, never] = [await s.use(spec, 'message_chat', { chat: 'chat-theirs00', message: 'Hello' }), await s.use(spec, 'message_chat', { chat: 'chat-neverwas', message: 'Hello' })]
  assert.equal(theirs.replaceAll('theirs00', 'X'), never.replaceAll('neverwas', 'X'))
  assert.match(never, /no chat/)
})

test('a person who lets agents read only named chats is asked nothing from others', async () => {
  const s = await office()
  await s.settings({}, { otherChats: 'named' })
  await oldChat(s, 'ses-prices00')
  assert.match(await refusal(question(s, await asker(s), PRICES)), /only the chats that they name with @/)
  const named = await asker(s, { message: 'Ask @chat-prices00' })
  assert.match((await answer(s, named, PRICES, 'What does it cost?', 'It costs 700.')).told, /700/)
})

test('a chat whose AI costs money is asked only when the person names it', async () => {
  const s = await office()
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(s.desk, { sources: [KEY] })
  const source = String((await s.records.list(s.me, 'aiSources'))[0]?.data?.['source'])
  await oldChat(s, 'ses-prices00', undefined, { pick: { source, chosen: true } })
  assert.match(await refusal(question(s, await asker(s), PRICES)), /cost money[\s\S]*@/)
  const named = await asker(s, { message: 'Ask @chat-prices00' })
  assert.match((await answer(s, named, PRICES, 'What does it cost?', 'It costs 700.')).told, /700/)
})

test('a chat whose document became private gives no answer from it', async () => {
  const s = await office()
  const page = { title: 'Document B', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] }
  await s.write('documents', 'B', page)
  await oldChat(s, 'ses-prices00', [['Read it', 'The PRICE is 5000.']], { sources: ['B'] })
  const main = await asker(s)
  const sent = question(s, main, PRICES)
  const copy = await askRun(s)
  await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
  await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  await s.done(copy, { text: 'The PRICE is 5000.' })
  const { text } = await sent.told()
  assert.match(text, /deleted or that this chat may no longer read/)
  assert.doesNotMatch(text, /5000/)
  assert.doesNotMatch(await refusal(question(s, main, PRICES, 'Tell me')), /5000/)
})

test('a question that waits while its source becomes private never reaches a computer', async () => {
  const s = await office()
  const page = { title: 'Document B', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] }
  await s.write('documents', 'B', page)
  await oldChat(s, 'ses-prices00', [['Read it', 'The PRICE is 5000.']], { sources: ['B'] })
  const main = await asker(s)
  const sent = question(s, main, PRICES)
  await leaves(sent)
  await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
  await s.write('documents', 'B', { ...page, issue: 'SECRET' })
  assert.deepEqual((await s.poll(s.desk)).map(({ id }) => id), [])
  const [row] = await asksOf(s, main)
  assert.deepEqual((await s.platform.db.query('select state, reason, prompt from runs_runs where id = $1', [row!.run])).rows, [{ state: 'failed', reason: 'source_closed', prompt: '' }])
})

test('the hidden copy is in no list, no search and no chat of the person', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const { copy } = await answer(s, main, PRICES, 'What about the zebra?', 'The zebra costs 700.')
  const found = await send(s, main, 'find_chats', { words: 'zebra' }).told()
  assert.doesNotMatch(found.text, /chat-[a-z0-9]+ ·/)
  assert.doesNotMatch((await send(s, main, 'read_chat', { chat: PRICES }).told()).text, /zebra/)
  assert.ok((await s.chats()).every(id => !id.startsWith('ask-')))
  const seen = await Promise.all(['/api/runs', `/api/runs?session=${copy.sessionId}`, `/api/runs/snapshot`].map(async path => (await s.app.request(path, { headers: s.person.headers })).text()))
  assert.doesNotMatch(seen.join('\n'), /zebra|ask-/)
})

test('a chat with sub-agents turned off has no way to ask', async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  await s.write('settings', 'computer', { agent: 'claude', models: {}, subagents: { on: false } })
  assert.match(await refusal(question(s, main, PRICES)), /no such tool|turned off/)
})
