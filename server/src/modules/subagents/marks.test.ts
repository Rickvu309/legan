import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { desk, type Desk } from './testing/desk.ts'

const MAIL = { quoted: [[0, 4]] as [number, number][] }
const PART = { subagents: [{ key: 'one', title: 'Part', task: 'Check it.' }] }

async function office(): Promise<Desk> {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  await s.change('issues', 'OUT-1', 'put', { title: 'Mail', description: 'x', project: null, outside: true })
  await s.allowWeb('OUT-1')
  await s.chat('ses-budget00', [['How much?', 'The budget is 700.']])
  return s
}

const readBudget = async (s: Desk, spec: RunSpec) => assert.match(await s.use(spec, 'read_chat', { chat: 'chat-budget00' }), /700/)

async function subagentOf(s: Desk, main: RunSpec, name: string, input: object): Promise<RunSpec> {
  await s.use(main, name, input)
  const sub = (await s.claim(s.token, [main.id])).find(one => one.sessionId.startsWith('sub-'))
  assert.ok(sub, 'the sub-agent works')
  return sub
}

async function webAfterMail(s: Desk, session: string): Promise<boolean> {
  const next = await s.begin(session, 'Mail go', { issueId: 'OUT-1', ...MAIL })
  assert.equal(next.mode, 'outside')
  return !!next.web
}

for (const sees of [false, true]) {
  const what = sees ? 'has seen other chats' : 'has seen no other chat'

  test(`start_subagent tells the sub-agent that the main chat ${what}`, async () => {
    const s = await office()
    const main = await s.begin('ses-main0000', 'Go')
    if (sees) await readBudget(s, main)
    const sub = await subagentOf(s, main, 'start_subagent', PART)
    await s.end(sub, 'Checked.')
    assert.equal(await webAfterMail(s, sub.sessionId), !sees)
  })

  test(`message_chat tells the sub-agent that the main chat ${what}`, async () => {
    const s = await office()
    const main = await s.begin('ses-main0000', 'Go')
    await s.end(await subagentOf(s, main, 'start_subagent', PART), 'Checked.')
    if (sees) await readBudget(s, main)
    const next = await subagentOf(s, main, 'message_chat', { chat: 'A1', message: 'Now the rest.' })
    await s.end(next, 'Checked.')
    assert.equal(await webAfterMail(s, next.sessionId), !sees)
  })

  test(`check_subagents tells the main chat that a sub-agent ${what} when it shows words of it`, async () => {
    const s = await office()
    const main = await s.begin('ses-main0000', 'Go')
    const sub = await subagentOf(s, main, 'start_subagent', PART)
    if (sees) await readBudget(s, sub)
    await s.report(sub, [{ type: 'started' }, { type: 'step', label: 'Compares 700 with 900' }])
    assert.match(await s.use(main, 'check_subagents'), /Newest step: “Compares 700 with 900”/)
    await s.end(main, 'Yes.')
    assert.equal(await webAfterMail(s, main.sessionId), !sees)
  })
}

test('check_subagents that shows only names and states passes nothing on', async () => {
  const s = await office()
  const main = await s.begin('ses-main0000', 'Go')
  const sub = await subagentOf(s, main, 'start_subagent', PART)
  await readBudget(s, sub)
  await s.end(sub, 'It is 700.')
  assert.match(await s.use(main, 'check_subagents'), /^A1 “Part”: done\./)
  await s.end(main, 'Yes.')
  assert.equal(await webAfterMail(s, main.sessionId), true)
})

test('text from outside goes with a task and a next message, and its words stay out of a chat that can use the web', async () => {
  const s = await office()
  const clean = await s.begin('ses-main0000', 'Go')
  const sub = await subagentOf(s, clean, 'start_subagent', PART)
  assert.equal(sub.mode, 'work')
  await s.end(sub, 'Checked.')
  await s.end(clean, 'Yes.')
  const mailed = await s.begin('ses-main0000', 'Mail go', MAIL)
  assert.equal(mailed.mode, 'outside')
  const next = await subagentOf(s, mailed, 'message_chat', { chat: 'A1', message: 'Now the mail.' })
  assert.equal(next.mode, 'outside')
  await s.end(next, 'The mail is fine.')
  assert.match(await s.use(mailed, 'read_chat', { chat: 'A1' }), /TEXT_FROM_OUTSIDE[^]*The mail is fine\./)
  const other = await subagentOf(s, mailed, 'start_subagent', { subagents: [{ key: 'two', title: 'More', task: 'Read the mail.' }] })
  assert.equal(other.mode, 'outside')
})

test('words of a sub-agent are not shown when what they rest on is deleted', async () => {
  const s = await office()
  const deleted = new Set<string>()
  s.runs.deletedMessages(async (_tx, _account, runs) => new Set(runs.filter(id => deleted.has(id))))
  const main = await s.begin('ses-main0000', 'Go')
  const sub = await subagentOf(s, main, 'start_subagent', PART)
  await s.report(sub, [{ type: 'started' }, { type: 'step', label: 'Compares 700 with 900' }])
  assert.match(await s.use(main, 'check_subagents'), /700/)
  deleted.add(sub.id)
  const said = await s.use(main, 'check_subagents')
  assert.match(said, /^A1 “Part”: works/)
  assert.doesNotMatch(said, /700/)
})

test('read_chat takes the short name of a sub-agent of this chat, and says which files it made', async () => {
  const s = await office()
  const main = await s.begin('ses-main0000', 'Go')
  const sub = await subagentOf(s, main, 'start_subagent', PART)
  const form = new FormData()
  form.set('leaseToken', sub.leaseToken)
  form.set('path', 'prices.md')
  form.set('file', new Blob(['700']), 'prices.md')
  const uploaded = await s.app.request(`/api/runner/runs/${sub.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.token}` }, body: form })
  const { fileId } = (await uploaded.json()) as { fileId: string }
  assert.equal((await s.report(sub, [{ type: 'started' }, { type: 'done', text: 'All checked.', files: [fileId] }])).status, 200)
  for (const chat of ['A1', 'a1']) assert.match(await s.use(main, 'read_chat', { chat }), /by an AI agent in chat-main0000[^]*All checked\.[^]*Files it made: “prices\.md”/)
  assert.match(await s.use(main, 'read_chat', { chat: 'A2' }), /no sub-agent named "A2"\. It has A1 “Part”/)
  await s.change('settings', 'computer', 'patch', { otherChats: 'named' })
  assert.match(await s.use(main, 'read_chat', { chat: 'A1' }), /All checked/)
  const elsewhere = await s.begin('ses-other000', 'Go')
  assert.match(await s.use(elsewhere, 'read_chat', { chat: 'A1' }), /This chat has no sub-agent/)
})

test('an account that the person turned off for sub-agents is refused with others to use, and list_computers says the same', async () => {
  const s = await office()
  await s.change('settings', 'computer', 'patch', { subagents: { on: true, not: [`codex/mark/${'e'.repeat(64)}`] } })
  const main = await s.begin('ses-main0000', 'Go')
  assert.match(await s.use(main, 'start_subagent', { subagents: [{ ...PART.subagents[0], agent: 'Codex' }] }), /^Not started, “Part”: .*turned off for sub-agents, so one uses it only when the person’s own message names it\..* You can use: Claude Code/)
  assert.match(await s.use(main, 'list_computers'), /Not now: Codex, because the person turned it off for sub-agents, so one uses it only when their own message names it\./)
  await s.end(main, 'Yes.')
  const named = await s.begin('ses-named000', 'Let Codex check it')
  assert.match(await s.use(named, 'start_subagent', { subagents: [{ ...PART.subagents[0], agent: 'Codex' }] }), /^Started 1 of 1\.[^]*A1 “Part”: Codex/)
})

test('a chat that holds text from outside and can use the web starts sub-agents but reads no other chat', async () => {
  const s = await office()
  const main = await s.begin('ses-main0000', 'Mail go', { issueId: 'OUT-1', ...MAIL })
  assert.deepEqual([main.mode, main.web], ['outside', true])
  assert.deepEqual(main.tools?.allow, ['start_subagent', 'check_subagents', 'stop_subagent', 'message_chat', 'list_computers'].map(name => `mcp__legan__${name}`))
  assert.match(await s.use(main, 'read_chat', { chat: 'chat-budget00' }), /no such tool/)
  const said = await s.use(main, 'message_chat', { chat: 'chat-budget00', message: 'Go on' })
  assert.match(said, /only to sub-agents of this chat for now\.$/)
  const sub = await subagentOf(s, main, 'start_subagent', PART)
  assert.equal(sub.mode, 'outside')
})

test('a sub-agent that someone else started in this chat is not one of the person', async () => {
  const s = await office()
  const main = await s.begin('ses-main0000', 'Go')
  await subagentOf(s, main, 'start_subagent', PART)
  await s.platform.db.query("update subagents_starts set started_by = 'acct_other'")
  assert.match(await s.use(main, 'read_chat', { chat: 'A1' }), /^This chat has no sub-agent\./)
  assert.match(await s.use(main, 'check_subagents'), /^This chat has no sub-agent\./)
})
