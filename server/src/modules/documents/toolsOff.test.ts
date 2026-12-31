import assert from 'node:assert/strict'
import { test } from 'node:test'
import { s } from './testing/deckRuns.ts'

type Chat = { runs: { id: string; toolsOff?: string }[] }
const saidOf = async (session: string, run: string) => ((await s.records.get(s.browser.accountId, 'agentSessions', session))!.data as Chat).runs.find(({ id }) => id === run)!.toolsOff

test('a chat that makes slides says when its slide tools were missing, and another chat of the same person does not', async () => {
  await s.start('Make slides', { sessionId: 'ses-lost' })
  const spec = await s.claim()
  assert.ok(spec.tools)
  await s.report(spec, { type: 'started', sessionId: 'agent-1', toolsOff: 'no_answer' })
  assert.match((await saidOf('ses-lost', spec.id))!, /^Legan couldn’t use its slide tools in this turn\. Claude Code on “Laptop” couldn’t reach Legan’s tools/)
  await s.start('Say hello', { sessionId: 'ses-plain' })
  const plain = await s.claim()
  assert.equal(plain.tools, undefined)
  await s.report(plain, { type: 'started', sessionId: 'agent-2', toolsOff: 'no_answer' })
  assert.equal(await saidOf('ses-plain', plain.id), undefined)
})
