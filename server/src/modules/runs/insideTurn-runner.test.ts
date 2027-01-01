import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, WaitingAnswer } from '../../../../shared/index.ts'
import type { RunView } from './index.ts'
import { NETWORK_MS, realRunner, until } from './testing/realRunner.ts'

const MESSAGES = ['One', 'Two', 'Three', 'Four', 'Five']
const SOON_MS = 2_000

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
  t.diagnostic(`From the person to the agent with ${NETWORK_MS} ms of network: ${waits.join(', ')} ms, median ${median} ms.`)
  assert.ok(median < SOON_MS, `${median} ms`)
})
