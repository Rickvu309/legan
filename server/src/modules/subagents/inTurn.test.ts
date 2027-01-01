import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { askRowOf, change, markWaiting } from '../runs/testing/turns.ts'
import { createStore } from './store.ts'
import { PROGRAMS, sourceOf, turn } from './testing/bench.ts'
import { makes } from './testing/makes.ts'
import { arrives, count, soon, staying, waits } from './testing/stays.ts'
import { send } from './testing/asks.ts'
import { sayAs } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const ANSWER = 'It costs 900 in all.'
const LATER = /End your turn now, when you have nothing else to do/

test('a start that waits brings the answer in the call, and no turn brings it again', async () => {
  const c = await staying()
  const told = c.begins(['price'])
  const sub = await c.work()
  await waits(told)
  await c.s.done(sub, { text: ANSWER })
  const text = await told
  assert.match(text, /^Started 1 of 1\.\n\nA1 “price”: /)
  assert.match(text, /A1 “price” is done\. Its answer:/)
  assert.equal(count(text, ANSWER), 1)
  assert.deepEqual(await createStore(c.s.platform).goesOnIn(c.s.platform.db, c.s.me, [c.main.sessionId]), [], 'a turn doesn’t come from itself')
  assert.doesNotMatch(text, LATER)
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
  assert.equal(count(await c.next(), ANSWER), 0)
})

test('without wait the call answers at once and the next turn brings the answer', async () => {
  const c = await staying()
  assert.match(await c.begins(['price'], { wait: false }), LATER)
  await c.s.done(await c.work(), { text: ANSWER })
  await c.ends()
  assert.deepEqual((await c.wakes()).map(prompt => count(prompt, ANSWER)), [1])
})

test('a message that waits brings the answer of the next task, and the call is not wound up with words that end the turn', async () => {
  const c = await staying()
  const first = c.begins(['price'])
  await c.s.done(await c.work(), { text: 'First.' })
  await first
  const told = c.tells('And with tax?')
  const sub = await c.work()
  await waits(told)
  await c.s.done(sub, { text: ANSWER })
  const text = await told
  assert.match(text, /^Your message to A1 “price” was sent\.\n\nAbout your sub-agents\./)
  assert.equal(count(text, ANSWER), 1)
  assert.doesNotMatch(text, LATER)
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
})

test('a message to a sub-agent that still works waits for both of its turns', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const sub = await c.work()
  const told = c.tells('And with tax?')
  await arrives(c.s, c.main)
  await waits(told)
  await c.s.done(sub, { text: 'First.' })
  await calm(c.s)
  await waits(told)
  await c.s.done(await c.work(), { text: ANSWER })
  const text = await told
  assert.deepEqual([count(text, 'First.'), count(text, ANSWER)], [1, 1])
  assert.doesNotMatch(text, LATER)
  assert.doesNotMatch(text, /still works|waits for it/)
  assert.match(text, /A1 “price” is done\. This is from an earlier turn of it, not from its newest one\. Its answer:\n.*\nFirst\./)
  assert.match(text, /A1 “price” is done\. Its answer:\n.*\nIt costs/)
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
})

test('the call waits for all of its sub-agents, and with each only for the first', async () => {
  for (const each of [false, true]) {
    const c = await staying()
    const told = c.begins(['one', 'two'], { each })
    const [one, two] = await c.works(2)
    await c.s.done(one!, { text: 'First.' })
    if (!each) await waits(told)
    else assert.match(await told, /First\.[\s\S]*Not done yet: A\d “/)
    await c.s.done(two!, { text: 'Second.' })
    const text = await told
    assert.deepEqual([count(text, 'First.'), count(text, 'Second.')], [1, each ? 0 : 1])
    await c.ends()
    assert.deepEqual((await c.wakes()).map(prompt => [count(prompt, 'First.'), count(prompt, 'Second.')]), each ? [[0, 1]] : [])
  }
})

test('a failure and a question for the main chat end the call early, and the question can be answered in the same turn', async () => {
  const c = await staying()
  const told = c.begins(['one', 'two'])
  const [one, two] = await c.works(2)
  await c.s.report(one!, [{ type: 'failed', error: 'The file is broken.' }])
  assert.match(await told, /The file is broken\.[\s\S]*Not done yet: A\d “/)
  const other = c.tells('Go on', { chat: two!.prompt.includes('Do one') ? 'A1' : 'A2' })
  await arrives(c.s, c.main)
  await c.s.report(two!, [{ type: 'question', text: 'Which year?' }])
  await calm(c.s)
  const asked = await other
  assert.match(asked, /Which year\?/)
  await c.ends()
  const wakes = await c.wakes()
  assert.equal(wakes.reduce((sum, prompt) => sum + count(prompt, 'The file is broken.'), 0), 0)
})

for (const wait of [true, false]) test(`a message that comes after a question is its answer, and ${wait ? 'the call waits for' : 'without wait the next turn brings'} what comes of it`, async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  await c.s.report(await c.work(), [{ type: 'question', text: 'Which year?' }])
  const call = c.tells('Go on', { wait })
  const sub = await c.work()
  assert.match(sub.prompt, /Go on/)
  if (wait) await waits(call)
  else await call
  await c.s.done(sub, { text: ANSWER })
  const text = await call
  await c.ends()
  const wakes = (await c.wakes()).join('\n')
  assert.deepEqual([count(text, ANSWER), count(wakes, ANSWER)], wait ? [1, 0] : [0, 1])
  assert.equal(count(text + wakes, 'Which year?'), 0)
})

test('a question that only the person can answer is not told as the agent’s to answer, and ends the call', async () => {
  const c = await staying()
  const told = c.begins(['one'])
  await c.s.report(await c.work(), [{ type: 'question', text: 'May I use the web for this?' }])
  const text = await told
  assert.match(text, /A1 asks something that only the person can answer/)
  assert.equal(count(text, 'May I use the web'), 0)
})

test('the same call again gets the same text, and a new call about the same work is not told it twice', async () => {
  const c = await staying()
  const told = c.begins(['price'], {}, 'a')
  const again = c.begins(['price'], {}, 'a')
  await c.s.done(await c.work(), { text: ANSWER })
  const texts = await Promise.all([told, again])
  assert.equal(texts[0], texts[1])
  assert.equal(await c.begins(['price'], {}, 'a'), texts[0])
  const other = await c.begins(['price'], {}, 'b')
  assert.match(other, /Legan gave you the result of A1 before\. If you don’t have it, read it with read_chat and the name A1\./)
  assert.equal(count(other, ANSWER), 0)
})

test('two calls that wait for the same sub-agent tell its answer once', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const sub = await c.work()
  const both = [c.begins(['price'], {}, 'a'), c.begins(['price'], {}, 'b')]
  await waits(both[0]!)
  await c.s.done(sub, { text: ANSWER })
  const texts = await Promise.all(both)
  assert.deepEqual(texts.map(text => count(text, ANSWER)).toSorted(), [0, 1])
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
})

test('a result of another own sub-agent comes along and never ends the call', async () => {
  const c = await staying()
  await c.begins(['one'], { wait: false })
  const one = await c.work()
  await c.s.report(one, [{ type: 'failed', error: 'First.' }])
  await calm(c.s)
  const told = c.begins(['two'])
  const two = await c.work()
  await waits(told)
  await c.s.done(two, { text: 'Second.' })
  const text = await told
  assert.deepEqual([count(text, 'First.'), count(text, 'Second.')], [1, 1])
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
})

test('an answer with files is not told in the call, and comes with its files in the next turn', async () => {
  const c = await staying()
  const told = c.begins(['price'])
  const sub = await c.work()
  await c.s.done(sub, { text: ANSWER, files: [await makes(c.s, sub, 'prices.csv')] })
  const text = await told
  assert.match(text, /A1 has ended and made files\. Its answer and files come with your next turn\./)
  assert.equal(count(text, ANSWER), 0)
  await c.ends()
  assert.deepEqual((await c.wakes()).map(prompt => count(prompt, ANSWER)), [1])
})

test('a turn that fails or is stopped after the call told its answer leaves the answer for a later turn, once', async () => {
  for (const how of ['fails', 'is stopped'] as const) {
    const c = await staying()
    const told = c.begins(['price'])
    await c.s.done(await c.work(), { text: ANSWER })
    assert.equal(count(await told, ANSWER), 1)
    if (how === 'fails') await c.s.report(c.main, [{ type: 'failed', error: 'Broken.' }])
    else {
      await c.s.runs.stop(c.s.me, c.main.id)
      await c.s.report(c.main, [{ type: 'stopped' }])
    }
    await calm(c.s)
    assert.equal(await c.later(ANSWER), 1, how)
  }
})

test('a call whose turn is stopped tells nothing', async () => {
  const c = await staying()
  const told = c.begins(['price'])
  const sub = await c.work()
  await waits(told)
  await c.s.runs.stop(c.s.me, c.main.id)
  await c.s.done(sub, { text: ANSWER })
  await calm(c.s)
  assert.equal(count(await told.catch(() => ''), ANSWER), 0)
  await c.s.report(c.main, [{ type: 'stopped' }])
  await calm(c.s)
  assert.equal(await c.later(ANSWER), 1)
})

test('text from someone else stays for the next turn while the turn has the web, and marks a turn without the web', async () => {
  const withWeb = await staying()
  const told = withWeb.begins(['price'])
  const sub = await withWeb.work()
  await change(withWeb.s.platform.db, sub.id, 'outside')
  await withWeb.s.done(sub, { text: ANSWER })
  const text = await told
  assert.equal(count(text, ANSWER), 0)
  assert.match(text, /hold text from someone else, and this turn may use the web/)
  await withWeb.ends()
  assert.deepEqual((await withWeb.wakes()).map(prompt => count(prompt, ANSWER)), [1])

  const c = await staying()
  await c.begins(['price'], { wait: false })
  const its = await c.work()
  await change(c.s.platform.db, c.main.id, 'outside')
  const call = c.begins(['price'])
  await waits(call)
  await change(c.s.platform.db, its.id, 'outside')
  await c.s.done(its, { text: ANSWER })
  assert.equal(count(await call, ANSWER), 1)
  assert.ok((await askRowOf(c.s.platform.db, c.main.id)).read?.includes(its.id))
})

test('a sub-agent that the person deletes while the call waits ends it, and the deletion is told once', async () => {
  const c = await staying()
  const told = c.begins(['price'])
  const sub = await c.work()
  await waits(told)
  await c.s.write('agentSessions', sub.sessionId, null)
  await calm(c.s)
  const text = await told
  assert.match(text, /A1/)
  assert.match(text, /deleted/)
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
})

test('a sub-agent that can’t start, that waits for a place or that is lost isn’t waited for', async () => {
  for (const [cause, says] of [['computer_full', /A1 can’t start right now, so this call didn’t wait for it\./], ['agent_not_ready', /A1 can’t start right now/]] as const) {
    const c = await staying()
    await c.begins(['price'], { wait: false })
    const [sub] = await c.s.subagents.list(c.s.me, c.main.id)
    await markWaiting(c.s.platform.db, sub!.run, cause, 'Not now.')
    const text = await c.begins(['price'])
    assert.match(text, says)
    assert.match(text, LATER)
  }
  const c = await staying()
  const told = c.begins(['price'])
  await c.s.report(await c.work(), [])
  await waits(told)
  c.s.platform.clock.advance(61_000)
  await c.s.report(c.main, [])
  await c.s.runs.sweep()
  await calm(c.s)
  assert.match(String(await soon(told)), /A1 has lost contact with its computer, so this call didn’t wait for it\./)
})

test('a refused part doesn’t keep the others from being waited for', async () => {
  const c = await staying()
  const told = sayAs(c.s, c.main, 'a', 'start_subagent', { wait: true, subagents: [{ key: 'one', title: 'One', task: 'Do one' }, { key: 'one', title: 'Two', task: 'Do two' }] })
  await c.s.done(await c.work(), { text: ANSWER })
  const text = await told
  assert.match(text, /Not started, “Two”/)
  assert.equal(count(text, ANSWER), 1)
})

test('a call without an id isn’t waited for, because nothing could repeat it', async () => {
  const c = await staying()
  const { text } = await send(c.s, c.main, 'start_subagent', { subagents: [{ key: 'one', title: 'One', task: 'Do one' }], wait: true }).told()
  assert.match(text, LATER)
})

test('each AI that has the tools gets the answer in the call', async () => {
  for (const agent of PROGRAMS.map(({ id }) => id as AgentId).filter(id => id === 'claude' || id === 'codex' || id === 'grok')) {
    const c = await staying({}, { pick: { source: sourceOf(agent), chosen: true } as never })
    const told = c.begins(['price'])
    await c.s.done(await c.work(), { text: ANSWER })
    assert.equal(count(await told, ANSWER), 1, agent)
  }
})

test('with sub-agents off the work gets no tools', async () => {
  const c = await staying()
  turn(c.s.platform, 'off')
  assert.ok(!(await c.s.main({ sessionId: 'ses-off' })).tools?.allow.includes('mcp__legan__start_subagent'))
})
