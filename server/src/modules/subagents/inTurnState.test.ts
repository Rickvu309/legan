import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { change } from '../runs/testing/turns.ts'
import { createInTurn, type Stayed } from './inTurn.ts'
import { createStore } from './store.ts'
import { toldOf } from './told.ts'
import { asker, office, wakesOf } from './testing/asks.ts'
import { sourceOf, turn } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { wakeUpOf } from './testing/sideBySide.ts'
import { arrives, count, soon, staying, waits, type Staying } from './testing/stays.ts'
import { sayAs } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const ANSWER = 'It costs 900 in all.'
const EARLIER = /A1 “price” is done\. This is from an earlier turn of it, not from its newest one\. Its answer:\n.*\nFirst\./
const LATER = /Legan starts your next turn/
const toldIn = async ({ s, main }: Staying) => (await toldOf(s.platform.db, s.me, main.sessionId)).filter(row => row.toldIn === main.id)

const ENDS = {
  'has files': { says: /A1 has ended its newest turn and made files\. Its answer and files come with your next turn\./, later: 1, end: async (c: Staying, sub: RunSpec) => c.s.done(sub, { text: ANSWER, files: [await makes(c.s, sub, 'prices.csv')] }) },
  'asks the person': { says: /A1 now asks something that only the person can answer, and they see the question\./, later: 0, end: async (c: Staying, sub: RunSpec) => c.s.report(sub, [{ type: 'question', text: 'May I use the web for this?' }]) },
  'has words that must wait': { says: /A1 has ended its newest turn, but its words hold text from someone else, and this turn may use the web\. They come with your next turn/, later: 1, end: async (c: Staying, sub: RunSpec) => { await change(c.s.platform.db, sub.id as RunId, 'outside'); await c.s.done(sub, { text: ANSWER }) } },
}
for (const [what, { says, later, end }] of Object.entries(ENDS)) test(`a call after a message says what came of that message when its turn ${what}, and the answer before it is marked as the earlier one`, async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const first = await c.work()
  const call = c.tells('And with tax?')
  await arrives(c.s, c.main)
  await waits(call)
  await c.s.done(first, { text: 'First.' })
  await calm(c.s)
  await end(c, await c.work())
  const text = await call
  assert.match(text, EARLIER)
  assert.match(text, says)
  assert.equal(count(text, ANSWER), 0)
  await c.ends()
  assert.equal((await c.wakes()).reduce((sum, prompt) => sum + count(prompt, ANSWER), 0), later)
})

test('when no words can be given the call speaks about the newest turn that was asked, not about the first one', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const first = await c.work()
  const call = c.tells('And with tax?')
  await arrives(c.s, c.main)
  await waits(call)
  await c.s.done(first, { text: 'First.', files: [await makes(c.s, first, 'first.csv')] })
  await calm(c.s)
  await c.s.report(await c.work(), [{ type: 'question', text: 'May I use the web for this?' }])
  const text = await call
  assert.match(text, /A1 asks something that only the person can answer/)
  assert.doesNotMatch(text, /made files|First\./)
})

for (const how of ['the setting', 'SUBAGENTS', 'the chat']) test(`a call ends soon when ${how} goes away, takes nothing, and the result stays for the next message`, async () => {
  const c = await staying()
  const call = c.begins(['price'])
  const sub = await c.work()
  await waits(call)
  if (how === 'SUBAGENTS') turn(c.s.platform, 'off')
  else if (how === 'the setting') await c.s.settings({ on: false })
  else await c.s.write('agentSessions', c.main.sessionId, null)
  const text = await Promise.race([call, sleep(7_000, 'still waits')])
  assert.match(text, /This chat can’t use sub-agents any more, so this call ended, and what they find comes with the person’s next message\.$/)
  assert.doesNotMatch(text, LATER)
  await c.s.done(sub, { text: ANSWER })
  assert.deepEqual(await toldIn(c), [])
  if (how === 'the chat') return
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
  assert.equal(count(await c.next(), ANSWER), 1)
})

test('sub-agents that are turned off between the end of the work and the answer of the call leave the answer untold', async () => {
  const c = await staying()
  const call = c.begins(['price'])
  const sub = await c.work()
  await waits(call)
  await c.s.platform.db.tx(async tx => {
    await createStore(c.s.platform).hold(tx, c.s.me, c.main.sessionId)
    await c.s.done(sub, { text: ANSWER })
    await sleep(300)
    await c.s.settings({ on: false })
  })
  const text = await call
  assert.match(text, /can’t use sub-agents any more/)
  assert.equal(count(text, ANSWER), 0)
  assert.deepEqual(await toldIn(c), [])
  await c.ends()
  assert.equal(count(await c.next(), ANSWER), 1)
})

async function fromOutside(agent: 'codex' | 'grok' | 'claude') {
  const s = await office()
  await s.write('issues', 'OPEN', { title: 'Own', description: 'Own words', project: null })
  const main = await asker(s, { sources: ['OPEN'], pick: { source: sourceOf(agent), chosen: true } })
  await s.records.markOutside(s.me, 'server:runs', { mutationId: 'runs:later:outside', id: 'OPEN' })
  const call = sayAs(s, main, 'a', 'start_subagent', { wait: true, subagents: [{ key: 'price', title: 'price', task: 'Read', documents: ['OPEN'] }] })
  let sub: RunSpec | undefined
  for (let i = 0; !sub && i < 200; i++) {
    sub = (await s.poll(s.desk)).find(spec => spec.sessionId.startsWith('sub-'))
    await sleep(10)
  }
  const wakes = async () => {
    await s.done(main)
    await calm(s)
    return wakesOf(s, main)
  }
  return { s, main, call, sub: sub!, wakes }
}

for (const agent of ['codex', 'grok', 'claude'] as const) for (const hasFiles of [false, true]) test(`${agent} is promised only what its next turn can bring of words from someone else${hasFiles ? ' with files' : ''}`, async () => {
  const { s, call, sub, wakes: ends } = await fromOutside(agent)
  await s.done(sub, { text: ANSWER, ...(hasFiles && { files: [await makes(s, sub, 'prices.csv')] }) })
  const text = await call
  const wakes = await ends()
  const prompts = wakes.map(({ prompt }) => prompt).join('\n')
  assert.equal(count(text, ANSWER), 0)
  if (agent === 'claude') {
    assert.match(text, hasFiles ? /A1 has ended and made files\. Its answer and files come with your next turn/ : /They come with your next turn, which can’t use the web/)
    assert.equal(count(prompts, ANSWER), 1)
    if (hasFiles) assert.deepEqual((await s.run(wakes[0]!.id)).inputs.map(({ path }) => path), ['A1/prices.csv'])
  } else {
    assert.match(text, /hold text from someone else, and the AI of this chat can’t read such text\. The person can read them in the chat of that sub-agent\./)
    assert.doesNotMatch(text, /come with your next turn/)
    assert.equal(prompts, '')
  }
})

for (const agent of ['codex', 'grok', 'claude'] as const) test(`a question with words from someone else is told to ${agent} as a question, and not as its to answer before it can read it`, async () => {
  const { s, main, call, sub, wakes } = await fromOutside(agent)
  await s.report(sub, [{ type: 'question', text: 'Which year?' }])
  const text = await call
  assert.match(text, /A1[^.]* asks something/)
  assert.doesNotMatch(text, /Which year\?|has ended|message_chat/)
  const prompts = (await wakes()).map(({ prompt }) => prompt).join('\n')
  if (agent === 'claude') {
    assert.match(text, /You get the question with your next turn, which can’t use the web\./)
    assert.equal(count(prompts, 'Which year?'), 1)
    assert.match(prompts, /asks something\. Answer with message_chat/)
  } else {
    assert.match(text, /the AI of this chat can’t read such text/)
    assert.equal(prompts, '')
    assert.ok((await toldOf(s.platform.db, s.me, main.sessionId)).some(({ what }) => what === 'asked_person'), 'the person is asked')
  }
})

test('a receipt says what is true after the wait', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const sub = await c.work()
  const call = c.begins(['price'])
  await waits(call)
  await c.s.done(sub, { text: ANSWER })
  const text = await call
  assert.match(text, /nothing new started\. .* It is done\./)
  assert.doesNotMatch(text, /still goes on/)
  assert.doesNotMatch(text, LATER)
})

test('a receipt tells apart who is done and who still works when the time is over', async () => {
  const c = await staying()
  await c.begins(['one', 'two'], { wait: false })
  const [one, two] = await c.works(2)
  await c.s.done(one!, { text: 'First.' })
  const seen: Stayed[] = []
  const held = { runId: c.main.id as RunId, workspace: c.s.me, person: c.s.me, session: c.main.sessionId, outside: false, web: true, starts: true, call: 'a'.repeat(32), agent: 'claude' }
  await createInTurn({ platform: c.s.platform, store: createStore(c.s.platform), runs: c.s.runs, wakeUp: wakeUpOf(c.s), waitMs: 300 })
    .stay(held, { sessions: [one!.sessionId, two!.sessionId], each: false, since: c.s.platform.clock.now() }, stayed => { seen.push(stayed); return stayed.text }, new AbortController().signal)
  assert.deepEqual([...seen[0]!.after.values()], [{ state: 'done', goes: false, isInLine: false }, { state: 'running', goes: true, isInLine: false }])
})

test('a message that the person’s own message in that chat comes after is still the one that the call answers', async () => {
  const c = await staying()
  const call = c.begins(['price'])
  const sub = await c.work()
  await c.s.done(sub, { text: ANSWER })
  assert.equal(count(String(await soon(call)), ANSWER), 1)
  const own = await c.s.runs.start(c.s.me, { sessionId: sub.sessionId, requestId: 'own-1', message: 'And for me?', startedBy: c.s.me })
  await c.s.works(own.id)
  assert.match(await c.begins(['price']), /Legan gave you the result of A1 before/)
})
