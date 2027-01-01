import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { LONGEST_AWAY_MS } from './goesOn.ts'
import { toolsOf } from './testing/tools.ts'
import { bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'
import { endInChat, whyEnded } from './whyEnded.ts'
import { workSays } from './workText.ts'

const ended = (reason: string) => ({ reason, resetsAt: null })
const KEPT = /Its conversation is kept, so ask it with message_chat to go on, and to check first whether its last step was done\./

for (const [how, end, why] of [
  ['whose computer restarted', { type: 'failed', error: 'Raw words', reason: 'runner_restarted' }, /failed, because Legan restarted on its computer\./],
  ['that its computer stopped', { type: 'stopped' }, /was stopped by its computer before it was done\. Nobody asked for that\./],
] as const) test(`a sub-agent ${how} after more than a day away is asked to go on, and its next turn goes on in the same conversation`, async () => {
  const s = await bench()
  const { main, subs, specs, wakes } = await family(s, 1)
  await s.done(main)
  s.platform.clock.advance(LONGEST_AWAY_MS + 1)
  await s.report(specs[0]!, [end])
  await s.drain()
  const [wake] = await wakes()
  const line = wake!.prompt.split('\n').find(text => text.includes('A1 “Part 1”')) ?? ''
  assert.match(line, why)
  assert.match(line, KEPT)
  assert.doesNotMatch(line, /again/)
  await s.works(wake!.id)
  const { says } = await toolsOf(s, wake!.id)
  assert.match(await says('message_chat', { messages: [{ chat: 'A1', message: 'Go on. Check first whether your last step was done.' }] }), /has its next task/)
  const next = (await s.subagents.list(s.me, wake!.id as RunId)).find(({ session }) => session === subs[0]!.session)
  const spec = await s.works(next!.run)
  assert.notEqual(spec.id, specs[0]!.id)
  assert.deepEqual([spec.sessionId, spec.folder, spec.resumeSessionId], [specs[0]!.sessionId, specs[0]!.folder, `agent-${specs[0]!.id.replace('_', '-')}`])
})

test('only an end in a chat says that the conversation is kept', () => {
  assert.equal(whyEnded(ended('runner_restarted')), 'failed, because Legan restarted on its computer')
  assert.match(endInChat(ended('runner_restarted')), KEPT)
  assert.match(endInChat(ended('plan_limit')), /another AI\. This one keeps its conversation, so after the limit it can go on where it stopped\.$/)
  for (const reason of ['machine_revoked', 'conversation_gone', 'agent_missing']) assert.doesNotMatch(endInChat(ended(reason)), /kept|keeps/)
})

test('work in another chat that its computer stopped is asked to go on, and a second start after lost contact says what it risks', () => {
  const run = { state: 'stopped', reason: null, waits: null, stopAsked: false, runId: 'run_1' as RunId } as const
  assert.match(workSays('chat-1', 'stopped', run, ''), KEPT)
  assert.doesNotMatch(workSays('chat-1', 'stopped', { ...run, stopAsked: true }, ''), KEPT)
  assert.match(workSays('chat-1', 'lost', { ...run, state: 'lost' }, ''), /You can wait, or give the work to another chat, but then it may be done twice\.$/)
})
