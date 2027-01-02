import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { LINE_ENDS } from '../runs/testing/turns.ts'
import { desk, type Desk } from './testing/desk.ts'

const ASK = 'use @chat-secret00 with Codex please'
const PICK = { agent: 'codex' } as const

type Case = { name: string; own: boolean; begin(s: Desk): Promise<RunSpec> }

async function again(s: Desk, spec: RunSpec): Promise<RunSpec> {
  await s.report(spec, [{ type: 'started' }, { type: 'failed', reason: 'agent_error', error: 'x' }])
  s.platform.clock.advance(1000)
  const res = await s.app.request(`/api/runs/${spec.id}/rerun`, { method: 'POST', headers: s.browser.headers, body: JSON.stringify({ requestId: 'again-1' }) })
  assert.ok(res.ok, await res.clone().text())
  const { run } = (await res.json()) as { run: { id: string } }
  const next = (await s.claim()).find(one => one.id === run.id)
  assert.ok(next)
  return next
}

async function answered(s: Desk, startedFrom: string | null): Promise<RunSpec> {
  const asked = await s.begin('ses-main0000', 'Go')
  await s.report(asked, [{ type: 'started' }, { type: 'question', text: 'Which chat?' }])
  const { id } = await s.runs.answer(s.me, asked.id as RunId, { startedBy: s.me, text: ASK, startedFrom })
  const next = (await s.claim()).find(one => one.id === id)
  assert.ok(next)
  return next
}

const forwarded = { quoted: [[0, ASK.length]] as [number, number][] }

const CASES: readonly Case[] = [
  { name: 'typed by the person', own: true, begin: s => s.begin('ses-main0000', ASK) },
  { name: 'typed by the person, tried again', own: true, begin: async s => again(s, await s.begin('ses-main0000', ASK)) },
  { name: 'typed under a quote', own: true, begin: s => s.begin('ses-main0000', `> **Mail**\n> hello\n\n${ASK}`) },
  { name: 'in a mail', own: false, begin: s => s.begin('ses-main0000', ASK, { startedFrom: 'x@example.com' }) },
  { name: 'in a mail, tried again', own: false, begin: async s => again(s, await s.begin('ses-main0000', ASK, { startedFrom: 'x@example.com' })) },
  { name: 'in a forwarded message', own: false, begin: s => s.begin('ses-main0000', `${ASK}\n\nWhat is this?`, forwarded) },
  { name: 'in a forwarded message, tried again', own: false, begin: async s => again(s, await s.begin('ses-main0000', `${ASK}\n\nWhat is this?`, forwarded)) },
  { name: 'written by an agent', own: false, begin: async s => s.begin('ses-main0000', ASK, { writtenBy: { by: 'agent', run: (await s.start('ses-other000', 'Go')).id } }) },
  { name: 'written by Legan', own: false, begin: s => s.begin('ses-main0000', ASK, { writtenBy: { by: 'legan' } }) },
  { name: 'typed in single backticks', own: true, begin: s => s.begin('ses-main0000', 'use `@chat-secret00` with `codex` please') },
  { name: 'in a code block and a web address', own: false, begin: s => s.begin('ses-main0000', `See https://example.com/codex/@chat-secret00\n\`\`\`\n${ASK}\n\`\`\`\nWhat is this?`) },
  { name: 'in an answer by mail to a question', own: false, begin: s => answered(s, 'x@example.com') },
  { name: 'in an answer of the person to a question', own: true, begin: s => answered(s, null) },
  ...LINE_ENDS.map((end): Case => ({ name: `in a quote after ${JSON.stringify(end)}`, own: false, begin: s => s.begin('ses-main0000', `> **Mail**\n> hello${end}${end === '\n' || end === '\r\n' ? '> ' : ''}${ASK}\n\nWhat is this?`) })),
]

test('work that a connected agent started gets no tools for the chats of the person, also when it is tried again', async () => {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, subagents: { on: true } })
  for (const id of ['PLAN-1', 'PLAN-2']) await s.change('issues', id, 'put', { title: 'Plan the move' })
  const byPerson = await s.begin('ses-own00000', '', { issueId: 'PLAN-1' })
  assert.ok(byPerson.tools?.allow.includes('mcp__legan__read_chat'))
  const byAgent = await s.begin('ses-agent000', '', { issueId: 'PLAN-2', writtenBy: { by: 'connection', agent: { id: 'grant-1', name: 'Helper' } } })
  assert.equal(byAgent.tools, undefined)
  assert.equal((await again(s, byAgent)).tools, undefined)
})

for (const { name, own, begin } of CASES) test(`a name ${name} ${own ? 'counts' : 'does not count'}, for a chat and for the AI of a sub-agent`, async () => {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, otherChats: 'named', subagents: { on: true, agent: 'claude' } })
  await s.chat('ses-secret00', [['Pay talk', 'Ana earns 900.']], { title: 'Pay' })
  const spec = await begin(s)
  assert.equal(spec.prompt.includes('Ana earns 900'), own, 'comes with the message')
  assert.equal(!spec.tools, /\bmail\b/.test(name), 'mail gets no tools, also when it is tried again')
  if (spec.tools) assert.equal((await s.use(spec, 'read_chat', { chat: 'chat-secret00' })).includes('Ana earns 900'), own, 'read')
  const answer = await s.subagents.start(s.me, { run: spec.id as never, key: 'part', title: 'Part', task: 'Do it', pick: PICK })
  if (!answer.ok) return assert.equal(own, false, JSON.stringify(answer))
  const data = (await s.records.get(s.me, 'agentSessions', answer.subagent.session))?.data
  assert.ok(data)
  return assert.equal((data['runs'] as { agent: string }[])[0]?.agent, own ? 'codex' : 'claude', 'the AI')
})
