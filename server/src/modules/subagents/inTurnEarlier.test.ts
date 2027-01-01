import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { change } from '../runs/testing/turns.ts'
import type { RunSpec } from '../machines/index.ts'
import type { SubRun } from './decide.ts'
import { makes } from './testing/makes.ts'
import { beside, wakeUpOf } from './testing/sideBySide.ts'
import { arrives, count, staying, waits, type Staying } from './testing/stays.ts'
import { asker, office, wakesOf } from './testing/asks.ts'
import { sayAs } from './testing/waiting.ts'
import { calm } from './testing/work.ts'
import { askedLast, partOf, type Seen } from './wake.ts'

const ANSWER = 'It costs 900 in all.'
const MARK = /This is from an earlier turn of it, not from its newest one\./
const MARKED_FIRST = /A1( “price”)? is done\. This is from an earlier turn of it, not from its newest one\.[^\n]* Its answer:\n(.*\n){0,3}?First\./
const ALSO = /An earlier turn of A1 also ended\. What came of it can’t be given in this turn\. You get news of it with your next turn\./

const row = (run: string, more: Partial<SubRun> = {}) => ({ run, session: 'sub-1', isAsked: true, isNewest: false, ...more }) as SubRun
const ORDERS: Record<string, { subs: SubRun[]; last: string | undefined }> = {
  'the newest turn that was asked, whatever the clocks say': { subs: [row('run_1', { createdAt: new Date(9_000) }), row('run_2', { isNewest: true, createdAt: new Date(1_000) })], last: 'run_2' },
  'a message in line, not the turn before it': { subs: [row('run_1'), row('wait_1', { isNewest: true })], last: 'wait_1' },
  'the last asked turn, not a newer one of the person': { subs: [row('run_1'), row('run_2'), row('run_3', { isAsked: false, isNewest: true })], last: 'run_2' },
  'a running asked turn, not an old message that nobody read': { subs: [row('run_2', { isNewest: true }), row('wait_1', { createdAt: new Date(9_000) })], last: 'run_2' },
  'an asked turn before one of the person, not a message that nobody read': { subs: [row('run_1'), row('run_2', { isAsked: false, isNewest: true }), row('wait_1')], last: 'run_1' },
  'a message that nobody read, when no asked turn is left': { subs: [row('run_2', { isAsked: false, isNewest: true }), row('wait_1')], last: 'wait_1' },
  'the newest turn, when nothing was asked': { subs: [row('run_1', { isAsked: false }), row('run_2', { isAsked: false, isNewest: true })], last: 'run_2' },
  'nothing of another chat': { subs: [row('run_1', { session: 'sub-2', isNewest: true })], last: undefined },
}
for (const [what, { subs, last }] of Object.entries(ORDERS)) test(`a call follows ${what}`, () => {
  assert.equal(askedLast({ subs }, 'sub-1')?.run, last)
})

for (const skew of [0, -10, -2_000]) test(`a message from a server whose clock is ${-skew} ms behind is waited for like any other`, async t => {
  const c = await staying()
  const other = await beside(c.s)
  t.after(() => other.platform.close())
  other.platform.clock.now = () => new Date(c.s.platform.clock.now().getTime() + skew)
  await c.begins(['price'], { wait: false })
  await c.s.done(await c.work(), { text: 'First.' })
  await calm(c.s)
  const call = c.tells('And with tax?', { on: other })
  const last = await c.work()
  await waits(call)
  await c.s.done(last, { text: ANSWER })
  const text = await call
  assert.deepEqual([count(text, 'First.'), count(text, ANSWER)], [1, 1])
  assert.match(text, MARKED_FIRST)
  assert.doesNotMatch(text, /Not done yet/)
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
})

const again = async ({ s, main }: Staying, run: string) =>
  (await wakeUpOf(s).brings.again({ accountId: s.me, sessionId: main.sessionId, person: s.me, documentId: null, repeats: null }, run as RunId))!.parts.map(({ says, words }) => [says, words].filter(Boolean).join('\n')).join('\n')

const HELD = {
  files: { newest: 1, end: async (c: Staying, spec: RunSpec) => c.s.done(spec, { text: 'First.', files: [await makes(c.s, spec, 'first.csv')] }) },
  'words from someone else': { newest: 0, end: async (c: Staying, spec: RunSpec) => { await change(c.s.platform.db, spec.id as RunId, 'outside'); await c.s.done(spec, { text: 'First.' }) } },
}
for (const [what, { newest, end }] of Object.entries(HELD)) test(`an earlier answer with ${what} that can’t be given yet is announced in the call and marked when it comes, also when that turn is prepared again`, async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const first = await c.work()
  const call = c.tells('And with tax?')
  await arrives(c.s, c.main)
  await waits(call)
  await end(c, first)
  await calm(c.s)
  const last = await c.work()
  await c.s.done(last, { text: ANSWER })
  const text = await call
  assert.deepEqual([count(text, 'First.'), count(text, ANSWER)], [0, newest])
  assert.match(text, ALSO)
  assert.doesNotMatch(text, MARK)
  await c.ends()
  const wakes = await wakesOf(c.s, c.main)
  assert.equal(wakes.length, 1)
  assert.deepEqual([count(wakes[0]!.prompt, 'First.'), count(wakes[0]!.prompt, ANSWER)], [1, 1 - newest])
  assert.match(wakes[0]!.prompt, MARKED_FIRST)
  assert.match(await again(c, wakes[0]!.id), MARKED_FIRST)
})

for (const isClosed of [false, true]) test(`an earlier answer whose document ${isClosed ? 'this chat may no longer read is' : 'stays open is'} announced as news only, and the next turn brings ${isClosed ? 'a notice without its words and files' : 'it with its file'}`, async () => {
  const s = await office()
  const plan = { title: 'Plan', blocks: [{ id: 'b1', type: 'paragraph', text: 'Prices' }] }
  await s.write('documents', 'PLAN', plan)
  const main = await asker(s, { sources: ['PLAN'] })
  const work = async (): Promise<RunSpec> => (await s.poll(s.desk)).find(({ sessionId }) => sessionId.startsWith('sub-'))!
  await sayAs(s, main, 'a', 'start_subagent', { subagents: [{ key: 'price', title: 'price', task: 'Read it', documents: ['PLAN'] }] })
  const first = await work()
  const call = sayAs(s, main, 'b', 'message_chat', { messages: [{ chat: 'A1', message: 'And with tax?' }], wait: true })
  await arrives(s, main)
  await waits(call)
  await s.done(first, { text: 'First.', files: [await makes(s, first, 'first.csv')] })
  await calm(s)
  const last = await work()
  if (isClosed) {
    await s.write('issues', 'SECRET', { title: 'Secret', importedPrivate: true, project: null })
    await s.write('documents', 'PLAN', { ...plan, issue: 'SECRET' })
  }
  await s.done(last, { text: ANSWER })
  const text = await call
  assert.match(text, ALSO)
  assert.doesNotMatch(text, /come(s)? with your next turn/)
  assert.deepEqual([count(text, 'First.'), count(text, ANSWER)], [0, isClosed ? 0 : 1])
  await s.done(main)
  await calm(s)
  const wakes = await wakesOf(s, main)
  assert.equal(wakes.length, 1)
  const [{ id, prompt }] = wakes as [typeof wakes[number]]
  assert.equal(count(prompt, 'First.'), isClosed ? 0 : 1)
  assert.equal(count(prompt, 'may no longer read, so they are not here'), isClosed ? 2 : 0)
  assert.deepEqual((await s.run(id)).inputs.map(({ path }) => path), isClosed ? [] : ['A1/first.csv'])
})

test('two answers of one sub-agent in the same turn are told apart, the first one as the earlier one', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const first = await c.work()
  await c.tells('And with tax?', { wait: false })
  await c.s.done(first, { text: 'First.' })
  await calm(c.s)
  await c.s.done(await c.work(), { text: ANSWER })
  await c.ends()
  const [wake] = await wakesOf(c.s, c.main)
  for (const text of [wake!.prompt, await again(c, wake!.id)]) {
    assert.match(text, MARKED_FIRST)
    assert.match(text, /A1 “price” is done\. Its answer:\n(.*\n)?It costs 900 in all\./)
    assert.equal(text.split(MARK).length, 2)
  }
})

test('an old message that nobody read is told once and doesn’t end a call that waits for a newer task, and has no mark', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const first = await c.work()
  await c.tells('Second', { wait: false })
  await c.s.report(first, [{ type: 'failed', error: 'It broke' }])
  await calm(c.s)
  const call = c.tells('Third')
  const last = await c.work()
  await waits(call)
  await c.s.done(last, { text: ANSWER })
  const text = await call
  assert.equal(count(text, ANSWER), 1)
  assert.match(text, /A1 “price” failed\.[^\n]*This is from an earlier turn of it/)
  assert.match(text, /didn’t read the message that you sent while it worked, because its turn before that failed\. Send it again if it is still needed\.(\n|$)/)
  assert.equal(text.split(MARK).length, 2)
  await c.ends()
  assert.deepEqual(await c.wakes(), [])
})

test('a turn of the person in the chat of the sub-agent is newer than the asked one and is never called an earlier one', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const sub = await c.work()
  await c.s.done(sub, { text: 'First.' })
  const own = await c.s.runs.start(c.s.me, { sessionId: sub.sessionId, requestId: 'own-1', message: 'And for me?', startedBy: c.s.me })
  await c.s.done(await c.s.works(own.id), { text: 'For you.' })
  const text = await c.begins(['price'])
  assert.equal(count(text, 'First.'), 1)
  assert.doesNotMatch(text, MARK)
  await c.ends()
  for (const prompt of [...await c.wakes(), await c.next()]) assert.doesNotMatch(prompt, MARK)
})

test('a deleted sub-agent is never called an earlier turn', async () => {
  const c = await staying()
  await c.begins(['price'], { wait: false })
  const sub = await c.work()
  await c.s.done(sub, { text: 'First.' })
  await calm(c.s)
  await c.s.write('agentSessions', sub.sessionId, null)
  await c.ends()
  const prompts = [...await c.wakes(), await c.next()]
  assert.ok(prompts.some(prompt => /was deleted by the person/.test(prompt)))
  for (const prompt of prompts) assert.doesNotMatch(prompt, MARK)
})

test('a question of a sub-agent that was told before is not called a result', async () => {
  const c = await staying()
  const call = c.begins(['price'])
  await c.s.report(await c.work(), [{ type: 'question', text: 'Which year?' }])
  assert.equal(count(await call, 'Which year?'), 1)
  const text = await c.begins(['price'])
  assert.match(text, /A1 still waits for the answer to its question\. Legan told you about it before\./)
  assert.doesNotMatch(text, /result of A1|has ended/)
})

const WHOSE: Record<string, { named?: object; run?: string; isEarlier: boolean }> = {
  'an own sub-agent': { isEarlier: true },
  'a chat that was asked': { named: { isAsked: true }, isEarlier: false },
  'a chat that got work': { named: { isAsked: true, isWork: true }, isEarlier: false },
  'a request to the person': { named: { isAsked: true, isWish: true }, isEarlier: false },
  'a deleted sub-agent': { named: { isDeleted: true }, isEarlier: false },
  'a message that nobody read': { run: 'wait_1', isEarlier: false },
}
for (const [whose, { named, run = 'run_1', isEarlier }] of Object.entries(WHOSE)) test(`an older part of ${whose} ${isEarlier ? 'has' : 'never has'} the mark of an earlier turn`, () => {
  const seen = { at: new Map([[run, { runId: run, sessionId: 'sub-1', requestId: null }]]), names: new Map([['sub-1', { name: 'A1', ...named }]]), subs: [row(run), row('run_2', { isNewest: true })], notes: new Map(), tasks: new Map(), reviews: new Set(), resumed: new Map(), unclear: new Map() } as unknown as Seen
  assert.equal(partOf(seen, run as RunId, 'done', 'words').isEarlier ?? false, isEarlier)
})
