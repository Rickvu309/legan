import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, WaitingAnswer } from '../../../../shared/index.ts'
import type { RunView } from './index.ts'
import { NETWORK_MS, realRunner, until } from './testing/realRunner.ts'

const MESSAGES = ['One', 'Two', 'Three', 'Four', 'Five']
const SOON_MS = 500

const AGENT = `
let count = 0
hears((text, read) => {
  note({ text })
  if (!count) begin('b5a0c2d4-0000-4000-8000-000000000001')
  read()
  say('I read message ' + count + '.')
  if (count++ === ${MESSAGES.length}) end('All read.')
})`

test('the real runner gives an agent each message while it works, soon after the person wrote it, and the turn ends once with all of them read', async t => {
  const { platform, me, post, lines, said, records } = await realRunner<{ text: string }>(t, { script: AGENT })
  const sends = (message: string, n: number) => post<{ run?: RunView; waiting?: WaitingAnswer }>('/api/runs', { sessionId: 'ses-now', requestId: `now-${n}`, message, waits: true, now: true })
  const { run } = await sends('Go', 0)
  await until(() => lines().length === 1, said('the agent to begin'))
  await until(async () => (await records.get(me, 'agentRuns', run!.id))?.data?.['takesMessages'], said('the turn to take messages'))
  const waits: number[] = []
  for (const [i, message] of MESSAGES.entries()) {
    const from = Date.now()
    const { waiting } = await sends(message, i + 1)
    assert.equal(waiting?.state, 'handed', JSON.stringify(waiting))
    const { at, text } = await until(() => lines()[i + 1], said(`the agent to hear “${message}”`))
    assert.ok(text.endsWith(message), text)
    waits.push(at - from)
  }
  const chat = async () => (await records.get(me, 'agentSessions', 'ses-now'))?.data as unknown as AgentSession
  const session = await until(async () => {
    const now = await chat()
    return now.activities.some(({ type }) => type === 'response') && now
  }, said('the turn to end'))
  assert.deepEqual([session.line, session.activities.filter(({ type }) => type === 'prompt').map(({ body, inside }) => [body, !!inside])], [[], [['Go', false], ...MESSAGES.map(message => [message, true])]])
  await platform.outbox.drain()
  assert.equal((await chat()).activities.filter(({ type }) => type === 'response').length, 1)
  const median = waits.toSorted((a, b) => a - b)[Math.floor(waits.length / 2)]!
  t.diagnostic(`Measured: from the person to the agent with ${NETWORK_MS} ms of network: ${waits.join(', ')} ms, median ${median} ms.`)
  assert.ok(median < SOON_MS, `${median} ms`)
})

const SILENT = `
let count = 0
hears((text, read) => {
  note({ text })
  if (!count++) { begin('b5a0c2d4-0000-4000-8000-000000000002'); read() }
})`

test('the real runner gives its agent a message once, however often the server says it', async t => {
  const { platform, me, post, lines, said, records } = await realRunner<{ text: string }>(t, { script: SILENT })
  const sends = (message: string, n: number) => post<{ run?: RunView; waiting?: WaitingAnswer }>('/api/runs', { sessionId: 'ses-once', requestId: `once-${n}`, message, waits: true, now: true })
  const { run } = await sends('Go', 0)
  await until(async () => (await records.get(me, 'agentRuns', run!.id))?.data?.['takesMessages'], said('the turn to take messages'))
  const { waiting } = await sends('One', 1)
  const isTaken = async () => (await platform.db.query('select 1 from runs_waiting where id = $1 and taken_at is not null', [waiting!.id])).rowCount
  await until(isTaken, said('the runner to confirm the message'))
  const before = platform.clock.now()
  await platform.db.query('update runs_waiting set taken_at = null where id = $1', [waiting!.id])
  platform.clock.advance(2000)
  await sends('Two', 2)
  await until(() => lines().some(({ text }) => text.endsWith('Two')), said('the agent to hear the second message'))
  const { rows: [told] } = await platform.db.query<{ at: Date }>('select told_at as at from runs_waiting where id = $1', [waiting!.id])
  assert.ok(told!.at > before)
  assert.deepEqual(lines().map(({ text }) => text.split('\n').at(-1)), ['Go', 'One', 'Two'])
})

const KEEPS = `
const keeps = uuid => {
  const folder = require('node:path').dirname(process.argv[1]) + '/.claude/projects/folder'
  fs.mkdirSync(folder, { recursive: true })
  fs.appendFileSync(folder + '/b5a0c2d4-0000-4000-8000-000000000003.jsonl', JSON.stringify({ type: 'user', uuid }) + '\\n')
}
let count = 0
hears((text, read, uuid) => {
  note({ text, pid: process.pid })
  const isFirst = !count++
  if (isFirst) begin('b5a0c2d4-0000-4000-8000-000000000003')
  if (!isFirst && text.endsWith('Two')) return
  keeps(uuid)
  read()
  if (isFirst && text.endsWith('Two')) end('All done.')
  else say('I read message ' + count + '.')
})`

test('the real runner is killed after a message reached the agent and before the agent read it: the message waits, starts once, and the one that was read never starts again', async t => {
  const { platform, me, post, restarts, lines, said, records } = await realRunner<{ text: string; pid: number }>(t, { script: KEEPS })
  const sends = (message: string, n: number) => post<{ run?: RunView; waiting?: WaitingAnswer }>('/api/runs', { sessionId: 'ses-again', requestId: `again-${n}`, message, waits: true, now: true })
  const chat = async () => (await records.get(me, 'agentSessions', 'ses-again'))?.data as unknown as AgentSession
  const prompts = async () => (await chat()).activities.filter(({ type }) => type === 'prompt').map(({ body, inside }) => [body, !!inside])
  const { run } = await sends('Go', 0)
  await until(async () => (await records.get(me, 'agentRuns', run!.id))?.data?.['takesMessages'], said('the turn to take messages'))
  await sends('One', 1)
  await until(async () => (await prompts()).length === 2, said('the agent to read the first message'))
  const { waiting } = await sends('Two', 2)
  assert.equal(waiting?.state, 'handed', JSON.stringify(waiting))
  await until(() => lines().length === 3, said('the second message to reach the agent'))
  await restarts()
  await until(async () => (await records.get(me, 'agentRuns', run!.id))?.data?.['state'] === 'failed', said('the runner to tell that it started again'))
  await platform.outbox.drain()
  assert.deepEqual([(await chat()).line?.map(({ id, state }) => [id, state]), await prompts()], [[[waiting.id, 'waiting']], [['Go', false], ['One', true]]])

  await post(`/api/runs/waiting/${waiting.id}/send`)
  await until(async () => (await chat()).activities.some(({ type }) => type === 'response'), said('the second message to start as a turn'))
  await platform.outbox.drain()
  assert.deepEqual([(await chat()).line, await prompts()], [[], [['Go', false], ['One', true], ['Two', false]]])
  const [first, ...others] = lines()
  assert.deepEqual(others.map(({ text, pid }) => [text.split('\n').at(-1), pid === first!.pid]), [['One', true], ['Two', true], ['Two', false]])
})
