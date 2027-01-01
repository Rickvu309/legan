import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { setupAgent } from './testing/agent.ts'

test('a Factory chat says when its tools were missing, and says nothing when they worked', async () => {
  const s = await setupAgent()
  const saidOf = async (run: string) => ((await s.records.get(s.person.accountId, 'agentSessions', 'chat'))!.data as { runs: { id: string; toolsOff?: string }[] }).runs.find(({ id }) => id === run)!.toolsOff
  const first = await s.start()
  assert.ok(first.tools)
  await s.desk.report(first, [{ seq: 1, type: 'started', sessionId: 'agent-1', toolsOff: 'no_answer' }, { seq: 2, type: 'done', text: 'Ready.', files: [] }])
  assert.match((await saidOf(first.id))!, /^Legan couldn’t look up or suggest changes to the project’s records in this turn\. Claude Code on “[^”]+” couldn’t reach Legan’s tools/)
  const next = await s.start()
  await s.desk.report(next, [{ seq: 1, type: 'started', sessionId: 'agent-1' }, { seq: 2, type: 'done', text: 'Ready.', files: [] }])
  assert.equal(await saidOf(next.id), undefined)
})

test('a Factory chat on a computer too old for the tools says so', async t => {
  const { toolsFrom } = AGENTS.claude
  t.after(() => Object.assign(AGENTS.claude, { toolsFrom }))
  const s = await setupAgent()
  Object.assign(AGENTS.claude, { toolsFrom: { ...toolsFrom, legan: '100.0.0' } })
  const spec = await s.start()
  assert.equal(spec.tools, undefined)
  await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
  const { runs } = (await s.records.get(s.person.accountId, 'agentSessions', 'chat'))!.data as { runs: { toolsOff?: string }[] }
  assert.match(runs[0]!.toolsOff!, /^Legan couldn’t look up or suggest changes to the project’s records in this turn\. Legan on “[^”]+” is too old to give Claude Code its tools\./)
})
