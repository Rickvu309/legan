import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { bench, type Bench } from './testing/bench.ts'
import { family, isWake } from './testing/turns.ts'

async function use(s: Bench, spec: RunSpec, name: string, args: object = {}): Promise<{ text: string; isError: boolean }> {
  const res = await s.call(spec.tools!.path, spec.tools!.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  const { result } = await res.json() as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: result.content[0]!.text, isError: !!result.isError }
}

const begin = (s: Bench, main: RunSpec, count: number, more: object = {}) =>
  use(s, main, 'start_subagent', { subagents: Array.from({ length: count }, (_, i) => ({ key: `k${i}`, title: `Part ${i + 1}`, task: 'Read it' })), ...more })
const wakesOf = async (s: Bench, main: RunSpec) => (await turnsIn(s.platform.db, s.me, main.sessionId)).filter(isWake)
const subsOf = (s: Bench, main: RunSpec) => s.subagents.list(s.me, main.id as RunId)

test('a working main chat sees and answers a question about the work, and a question about what is allowed stays with the person', async () => {
  const s = await bench()
  const main = await s.main()
  await begin(s, main, 2)
  const [work, allowed] = await subsOf(s, main)
  await s.report(await s.works(work!.run), [{ type: 'question', text: 'Which of the two files is the newest?' }])
  await s.report(await s.works(allowed!.run), [{ type: 'question', text: 'May I use the web?' }])
  const { text } = await use(s, main, 'check_subagents')
  assert.match(text, /A1 “Part 1”: asks something\. It asks: “Which of the two files is the newest\?”\. Answer with message_chat/)
  assert.match(text, /A2 “Part 2”: asks something that only the person can answer\. The person sees the question\./)
  assert.doesNotMatch(text, /May I use the web/)
  const refused = await use(s, main, 'message_chat', { messages: [{ chat: 'A2', message: 'Yes' }] })
  assert.deepEqual([refused.isError, /only the person can answer/.test(refused.text)], [true, true])
  const answered = await use(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'The second' }] })
  assert.equal(answered.isError, false, answered.text)
  const now = await subsOf(s, main)
  assert.deepEqual(now.map(({ state }) => state), ['queued', 'waiting_input'])
  assert.equal((await s.run(now[0]!.run)).message, 'The second')
})

for (const each of [true, false]) {
  test(`with two sub-agents, ${each ? 'each end starts a turn when the main chat asked for that' : 'one end waits for the other when the main chat did not ask for each'}`, async () => {
    const s = await bench()
    const main = await s.main()
    const { text } = await begin(s, main, 2, each ? { each } : {})
    assert.match(text, each ? /Legan starts your next turn each time one of them is done, fails or asks something\.$/ : /when all of them are done, or earlier when one fails or asks something\.$/)
    const wakes = () => wakesOf(s, main)
    const [one, two] = await subsOf(s, main)
    await s.done(main)
    await s.done(await s.works(one!.run), { text: 'One.' })
    await s.drain()
    const [first, ...others] = await wakes()
    assert.deepEqual([!!first, others.length], [each, 0])
    if (first) await s.done(await s.works(first.id))
    await s.done(await s.works(two!.run), { text: 'Two.' })
    await s.drain()
    assert.equal((await wakes()).length, each ? 2 : 1)
  })
}

test('the turn that Legan starts says why a sub-agent failed in the same words as check_subagents, without the raw words', async () => {
  const s = await bench()
  const main = await s.main({ message: 'Ask Codex too' })
  await use(s, main, 'start_subagent', { subagents: ['Codex', undefined, undefined].map((agent, i) => ({ key: `k${i}`, title: `Part ${i + 1}`, task: 'Read it', ...(agent && { agent }) })) })
  const ends = [
    { error: 'Raw usage words', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: '2027-01-01T14:30:00.000Z' } },
    { error: 'Raw login words', reason: 'account_signed_out' }, { error: 'Odd words' },
  ]
  for (const [i, sub] of (await subsOf(s, main)).entries()) await s.report(await s.works(sub.run), [{ type: 'failed', ...ends[i]! }])
  const checked = (await use(s, main, 'check_subagents')).text
  await s.done(main)
  await s.drain()
  const prompt = (await wakesOf(s, main))[0]!.prompt
  for (const line of [
    'ended, because its AI reached its plan limit. It can go on at 2027-01-01 14:30 UTC. You can give the work to another AI.',
    'failed, because its AI is signed out on that computer. The person has to sign in there again.',
  ]) assert.deepEqual([checked.includes(line), prompt.includes(line)], [true, true], line)
  assert.match(prompt, /A3 “Part 3” failed\. What it said:\s+[^]*Odd words/)
  assert.doesNotMatch(checked + prompt, /Raw/)
})

test('a failure that Legan explains has no words to hold back, so it starts no second turn for them', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', { title: 'From a mail', description: 'Please read this', project: null, outside: true })
  const f = await family(s, 1)
  await s.done(f.specs[0]!)
  const read = await s.runs.start(s.me, { sessionId: f.subs[0]!.session, requestId: 'mail-1', message: 'Read the mail', startedBy: s.me, issueId: 'MAIL', pick: { agent: 'claude', chosen: true } })
  await s.report(await s.works(read.id), [{ type: 'failed', error: 'Raw words', reason: 'account_signed_out' }])
  await s.done(await s.works(f.main.id))
  const own = await f.write('How did it go?')
  const asked = (await f.turns()).find(({ id }) => id === own.id)!
  assert.match(asked.prompt, /failed, because its AI is signed out on that computer/)
  assert.doesNotMatch(asked.prompt, /are not here|Raw words/)
  await s.done(await s.works(own.id))
  await s.drain()
  assert.deepEqual(await f.wakes(), [])
})
