import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { writeInside, type Inside } from '../runs/testing/turns.ts'
import { desk, type Desk } from './testing/desk.ts'

const ASK = 'use @chat-secret00 with Codex please'
const PICK = { agent: 'codex' } as const

async function work() {
  const s = await desk()
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, otherChats: 'named', subagents: { on: true, agent: 'claude' } })
  await s.chat('ses-secret00', [['Pay talk', 'Ana earns 900.']], { title: 'Pay' })
  const spec = await s.begin('ses-main0000', 'Go')
  const reads = async (by: RunSpec = spec) => (await s.use(by, 'read_chat', { chat: 'chat-secret00' })).includes('Ana earns 900')
  let n = 0
  const starts = async (run: string = spec.id) => {
    const answer = await s.subagents.start(s.me, { run: run as never, key: `part-${++n}`, title: 'Part', task: 'Do it', pick: PICK })
    if (!answer.ok) return false
    const { data } = (await s.records.get(s.me, 'agentSessions', answer.subagent.session))!
    return (data!['runs'] as { agent: string }[])[0]?.agent === 'codex'
  }
  return { ...s, spec, reads, starts }
}

async function again(s: Desk, spec: RunSpec): Promise<RunSpec> {
  await s.report(spec, [{ type: 'started' }, { type: 'failed', reason: 'agent_error', error: 'x' }])
  s.platform.clock.advance(1000)
  const res = await s.app.request(`/api/runs/${spec.id}/rerun`, { method: 'POST', headers: s.browser.headers, body: JSON.stringify({ requestId: `again-${spec.id}` }) })
  const { run } = (await res.json()) as { run: { id: string } }
  const next = (await s.claim()).find(one => one.id === run.id)
  assert.ok(next)
  return next
}

const CASES: readonly { name: string; own: boolean; text?: string; more?: Inside }[] = [
  { name: 'was read', own: true },
  { name: 'was given to the agent', own: true, more: { state: 'handed' } },
  { name: 'may have been read', own: false, more: { state: 'unclear' } },
  { name: 'still waits', own: false, more: { state: 'own_waiting' } },
  { name: 'was taken back', own: false, more: { state: 'stopped' } },
  { name: 'was written by an agent', own: false, more: { from: 'ses-other000' } },
  { name: 'was written by someone else', own: false, more: { person: 'acct_other' as AccountId } },
  { name: 'has the name only in a quoted line', own: false, text: `> ${ASK}\n\nWhat is this?` },
  { name: 'has the name only in a code block', own: false, text: `\`\`\`\n${ASK}\n\`\`\`` },
]

for (const { name, own, text = ASK, more } of CASES) test(`a name in a message inside a turn ${own ? 'counts' : 'does not count'} when the message ${name}, for a chat and for the AI of a sub-agent`, async () => {
  const s = await work()
  assert.deepEqual([await s.reads(), await s.starts()], [false, false], 'the message that began the turn names nothing')
  await writeInside(s.platform.db, s.spec.id, text, more)
  assert.deepEqual([await s.reads(), await s.starts()], [own, own])
})

test('a name in a message inside a turn counts again in each new attempt, and comes with it', async () => {
  const s = await work()
  await writeInside(s.platform.db, s.spec.id, ASK)
  const second = await again(s, s.spec)
  const third = await again(s, second)
  for (const spec of [second, third]) assert.ok(spec.prompt.includes('Ana earns 900'), 'the named chat comes with the attempt')
  assert.deepEqual([await s.reads(third), await s.starts(third.id)], [true, true])
})

test('a name in a message inside a turn counts for its chat, not for another one', async () => {
  const s = await work()
  await writeInside(s.platform.db, s.spec.id, ASK)
  await s.end(s.spec, 'Done.')
  const next = await s.begin('ses-main0000', 'And now?')
  assert.equal(await s.reads(next), true)
  assert.equal(await s.starts(next.id), false, 'the AI is chosen for one request')
  await s.end(next, 'Done.')
  assert.equal(await s.reads(await s.begin('ses-third000', 'Go')), false)
})

test('a message inside a turn is in what another chat reads, with who wrote it', async () => {
  const s = await desk()
  const other = await s.begin('ses-other000', 'Go')
  const at = (ms: number) => new Date(s.platform.clock.now().getTime() + ms)
  await writeInside(s.platform.db, other.id, 'Use the zebra paper', { at: at(1) })
  await writeInside(s.platform.db, other.id, 'The stripes are ready', { from: 'ses-third000', at: at(2) })
  await writeInside(s.platform.db, other.id, 'Not read yet', { state: 'handed' })
  await s.end(other, 'Printed.')
  const main = await s.begin('ses-main0000', 'Look at @chat-other000')
  const agent = 'by an AI agent in chat-third000, not the person'
  assert.match(main.prompt, new RegExp(`Last message there, by the person:\\s+Go\\s+Written while it worked, ${agent}:\\s+The stripes are ready`))
  assert.match(main.prompt, /This is cut\. For the rest, use read_chat with chat-other000\./)
  const read = await s.use(main, 'read_chat', { chat: 'chat-other000' })
  assert.ok(read.includes(`Message by the person: Go\n\nWritten while it worked, by the person: Use the zebra paper\n\nWritten while it worked, ${agent}: The stripes are ready\n\nClaude Code: Printed.`), read)
  assert.ok(!read.includes('Not read yet'))
  assert.match(await s.use(main, 'find_chats', { words: 'zebra' }), /Match in a message by the person: Use the zebra paper\nAnswer to it: Printed\./)
  assert.match(await s.use(main, 'find_chats', { words: 'go' }), /Match in a message by the person: Go/)
  await s.end(main, 'Read.')
  const last = await s.begin('ses-main0000', 'And now?')
  assert.ok((await s.use(last, 'find_chats', {})).includes(`Last message, by the person: Go\nWritten while it worked, ${agent}: The stripes are ready`))
})
