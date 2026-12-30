import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { RunView } from '../runs/index.ts'
import { untilItStarts } from './reply.ts'
import { CLAUDE, fixture, runner, sendEmail, setup, signIn } from './testing/support.ts'

const says = (agent: string, mode: string) => untilItStarts({ state: 'queued', queuedCause: 'agent_not_ready', mode, agent } as RunView)?.split(' is not ready')[0]

test('a message that waits names its agent, also one that is not listed', () => {
  for (const mode of ['work', 'outside']) assert.deepEqual(['claude', 'codex', 'third'].map(agent => says(agent, mode)), ['Claude Code', 'Codex', 'third'], mode)
})

test('a mail from someone else does not go to an agent that a person has to choose', async t => {
  t.after(() => {
    Object.assign(AGENTS.claude, { byChoice: false })
    Object.assign(AGENTS.codex.can, { outsideText: false })
  })
  Object.assign(AGENTS.claude, { byChoice: true })
  Object.assign(AGENTS.codex.can, { outsideText: true })
  const s = await setup(t, { router: false, codexOutside: 'open' })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await (await runner(s, accountId, [CLAUDE])).claim()
  assert.equal((await sendEmail(s, fixture('1-new-request.eml'))).status, 202)
  assert.equal(await s.handle.processNext(), true)
  await s.platform.outbox.drain()
  assert.deepEqual((await s.records.list(accountId, 'agentRuns')).map(run => run.data?.['agent']), ['codex'])
})
