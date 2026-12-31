import assert from 'node:assert/strict'
import { test } from 'node:test'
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
