import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerTools, tool, type RunId } from '../../platform/index.ts'
import { z } from 'zod'
import type { RunSpec } from '../machines/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { callIn } from './calls.ts'
import { askRun, asker, asksOf, office, oldChat } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { agreeing, SAYS } from './testing/consent.ts'
import { copyOf, points, round, TEXT } from './testing/reviews.ts'
import { beside, settle, type Other } from './testing/sideBySide.ts'
import { calm, PRICES, TASK, TO, turnsOf, workplace } from './testing/work.ts'

const ID = 'a1'.repeat(16)
const NEW = 'b2'.repeat(16)

async function call({ app }: Pick<Other, 'app'>, { tools }: RunSpec, name: string, input: object, id: string | null = ID, more: Record<string, string> = {}): Promise<string> {
  const res = await app.request(tools!.path, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}`, ...(id && { 'legan-call-id': id }), ...more },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }),
  })
  assert.equal(res.status, 200)
  const { result } = await res.json() as { result: { content: [{ text: string }]; isError?: boolean } }
  return `${result.isError ? 'refused: ' : ''}${result.content[0].text}`
}

const WORK = { messages: [{ chat: PRICES, message: TASK, kind: 'work' }] }
const NEXT = { messages: [{ chat: 'A1', message: TASK }] }
const PART = { subagents: [{ key: 'prices', title: 'Prices', task: TASK }] }
const count = async (s: Bench, session = TO) => (await turnsOf(s, session)).filter(({ message }) => message === TASK).length
const sent = async (s: Bench) => (await s.platform.db.query<{ sent: number }>("select (select count(*) from subagents_asks where kind = 'work')::int + (select count(*) from subagents_starts where is_next)::int as sent")).rows[0]!.sent

async function family() {
  const { s, main } = await workplace()
  const sub = await s.started(main.id)
  await s.done(await s.works(sub.run))
  return { s, main, sub }
}

const last = async (s: Bench, session = TO) => (await turnsOf(s, session)).at(-1)!
const ends = {
  'is done': async (s: Bench, session?: string) => s.done(await s.works((await last(s, session)).id)),
  failed: async (s: Bench, session?: string) => void await s.report(await s.works((await last(s, session)).id), [{ type: 'failed', message: 'It broke.' }]),
  'was stopped': async (s: Bench, session?: string) => void await s.runs.stop(s.me, (await last(s, session)).id as RunId),
}

for (const [what, end] of Object.entries(ends)) {
  test(`work: the same id after the first one ${what} gets the first answer and starts nothing, and a new id starts it as before`, async () => {
    const { s, main } = await workplace()
    const first = await call(s, main, 'message_chat', WORK)
    assert.match(first, /has the work\. It starts now/)
    await calm(s)
    await end(s)
    assert.equal(await call(s, main, 'message_chat', WORK), first)
    await calm(s)
    assert.deepEqual([await count(s), await sent(s)], [1, 1])
    const again = await call(s, main, 'message_chat', WORK, NEW)
    await calm(s)
    assert.deepEqual([/nothing was sent twice/.test(again), await count(s)], what === 'is done' ? [true, 1] : [false, 2])
  })

  test(`a message to a sub-agent: the same id after its turn ${what} gets the first answer and starts nothing, and a new id starts it`, async () => {
    const { s, main, sub } = await family()
    const first = await call(s, main, 'message_chat', NEXT)
    assert.match(first, /has its next task/)
    await end(s, sub.session)
    assert.equal(await call(s, main, 'message_chat', NEXT), first)
    assert.deepEqual([await count(s, sub.session), await sent(s)], [1, 1])
    assert.match(await call(s, main, 'message_chat', NEXT, NEW), /has its next task/)
    assert.equal(await count(s, sub.session), 2)
  })
}

test('a message to a sub-agent whose answer an earlier server kept only as a note: the same id gets the whole answer with that note', async () => {
  const { s, main, sub } = await family()
  const first = await call(s, main, 'message_chat', NEXT)
  for (const [note, said] of [['It runs with another model.', first.replace('has its next task.', 'has its next task. It runs with another model.')], ['', first]] as const) {
    await s.platform.db.query('update subagents_runs set calls = (select jsonb_object_agg(key, $1::text) from jsonb_each(calls)) where calls <> $2', [note, '{}'])
    assert.equal(await call(s, main, 'message_chat', NEXT), said)
  }
  assert.deepEqual([await count(s, sub.session), await sent(s)], [1, 1])
})

test('work taken back in between: the same id says what it said and sends nothing, and the same id of the taking back takes nothing that came later', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  const first = await call(s, main, 'message_chat', WORK)
  const back = await call(s, main, 'stop_subagent', { chat: PRICES }, NEW)
  assert.match(back, /is taken back/)
  assert.equal(await call(s, main, 'message_chat', WORK), first)
  assert.match(await call(s, main, 'stop_subagent', { chat: PRICES }, null), /No work of this chat waits/)
  assert.match(await call(s, main, 'message_chat', WORK, 'c3'.repeat(16)), /has the work/)
  assert.equal(await call(s, main, 'stop_subagent', { chat: PRICES }, NEW), back)
  await s.done(busy)
  await calm(s)
  assert.equal(await count(s), 1)
})

test('a call that found its work in line and made none itself makes none when it comes again after that work was taken back', async () => {
  const { s, main } = await workplace()
  await asker(s, { sessionId: TO, message: 'Go' })
  await call(s, main, 'message_chat', WORK, NEW)
  const first = await call(s, main, 'message_chat', WORK)
  assert.match(first, /has this work already/)
  await call(s, main, 'stop_subagent', { chat: PRICES }, null)
  assert.equal(await call(s, main, 'message_chat', WORK), first)
  assert.equal(await sent(s), 1)
})

test('a stop of a sub-agent with the same id says what it said, and leaves alone what the sub-agent got later', async () => {
  const { s, main, sub } = await family()
  await call(s, main, 'message_chat', NEXT)
  const first = await call(s, main, 'stop_subagent', { chat: 'A1' })
  assert.match(first, /is stopped/)
  assert.equal(await call(s, main, 'stop_subagent', { chat: 'A1' }), first)
  await call(s, main, 'message_chat', NEXT, NEW)
  assert.equal(await call(s, main, 'stop_subagent', { chat: 'A1' }), first)
  assert.equal((await last(s, sub.session)).state, 'queued')
  assert.match(await call(s, main, 'stop_subagent', { chat: 'A1' }, NEW), /is stopped/)
})

test('a start with the same id says that it started the sub-agent, and with a new id that the chat has it', async () => {
  const { s, main } = await workplace()
  const first = await call(s, main, 'start_subagent', PART)
  assert.equal(await call(s, main, 'start_subagent', PART), first)
  assert.notEqual(await call(s, main, 'start_subagent', PART, NEW), first)
  const { rows } = await s.platform.db.query('select 1 from subagents_starts')
  assert.equal(rows.length, 1)
})

test('a question and work in one call: the same id after 40 seconds asks nothing new, sends nothing new and gives both answers', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-dates000')
  const both = { messages: [...WORK.messages, { chat: 'chat-dates000', message: 'When is it?', kind: 'ask' }] }
  const first = call(s, main, 'message_chat', both)
  const copy = await askRun(s)
  await calm(s)
  await ends.failed(s)
  s.platform.clock.advance(40_000)
  const second = call(s, main, 'message_chat', both)
  await s.done(copy, { text: 'In May.' })
  assert.equal(await second, await first)
  assert.match(await first, /has the work\. It starts now[\s\S]*In May\./)
  await calm(s)
  assert.deepEqual([await count(s), (await asksOf(s, main)).length], [1, 2])
})

test('a round of a review sent again with the same id, also on another server and after its answer, is one round with one answer', async one => {
  const { s, main } = await workplace()
  const other = await beside(s)
  one.after(() => other.platform.close())
  await round(s, main, TEXT, points(1, 2))
  const next = { messages: [{ chat: PRICES, message: 'It costs 800 now.', kind: 'review' }] }
  const together = Promise.all([call(s, main, 'message_chat', next), call(other, main, 'message_chat', next)])
  await s.done(await copyOf(s), { text: points(3) })
  const [first, second] = await together
  assert.match(first, /Round 2 of 5\. Open: 3\./)
  assert.equal(second, first)
  assert.equal(await call(s, main, 'message_chat', next), first)
  assert.equal((await asksOf(s, main)).length, 2)
  assert.match((await round(s, main, 'And now 750.', 'Agreed')).told, /It agrees, after 3 rounds/)
  assert.equal(await call(other, main, 'message_chat', next), first)
})

test('the last message that a request has left is still told as sent when its call comes again', async () => {
  const { s, main } = await workplace()
  await s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select $1, 'main-x', 'k' || i, $1, $2, $2, 'x', 'ask-x', 'run_x' || i, now() from generate_series(1, 19) i`, [s.me, main.id])
  const first = await call(s, main, 'message_chat', WORK)
  assert.match(first, /has the work/)
  await calm(s)
  await ends.failed(s)
  assert.equal(await call(s, main, 'message_chat', WORK), first)
  assert.match(await call(s, main, 'message_chat', WORK, NEW), /already sent 20 messages/)
})

test('three sub-agents at once and ten in a request: a start that comes again uses no place', async () => {
  const { s, main } = await workplace()
  const parts = { subagents: [0, 1, 2].map(i => ({ key: `part-${i}`, title: `Part ${i}`, task: TASK })) }
  const first = await call(s, main, 'start_subagent', parts)
  assert.equal(await call(s, main, 'start_subagent', parts), first)
  assert.match(await call(s, main, 'start_subagent', PART, NEW), /^refused: [\s\S]*already has 3 sub-agents/)
})

test('an id counts only for its chat and text, and only inside its own run', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-dates000')
  await call(s, main, 'message_chat', WORK)
  assert.match(await call(s, main, 'message_chat', { messages: [{ ...WORK.messages[0], message: 'Write the letter' }] }), /has the work/)
  assert.match(await call(s, main, 'message_chat', { messages: [{ ...WORK.messages[0], chat: 'chat-dates000' }] }), /has the work/)
  const other = await asker(s, { sessionId: 'main-other', requestId: 'other' })
  assert.match(await call(s, other, 'message_chat', WORK), /has the work/)
  await calm(s)
  assert.equal(await sent(s), 4)
})

test('an id of another shape is no id', async () => {
  assert.equal(callIn(ID), ID)
  for (const wrong of [undefined, '', 'a1', ID.toUpperCase(), `${ID}a`, `${ID}\n`, `${ID}, ${ID}`, 'g'.repeat(32)]) assert.equal(callIn(wrong), undefined, String(wrong))
  const { s, main } = await workplace()
  await call(s, main, 'message_chat', WORK, 'A'.repeat(32))
  assert.match(await call(s, main, 'message_chat', WORK, 'A'.repeat(32)), /nothing was sent twice/)
  assert.deepEqual((await s.platform.db.query('select 1 from subagents_runs where calls <> \'{}\'')).rows, [])
})

test('what is kept of a call holds neither its id nor its words', async () => {
  const { s, main } = await family()
  await call(s, main, 'message_chat', NEXT)
  await call(s, main, 'message_chat', WORK)
  await call(s, main, 'start_subagent', PART)
  const { rows } = await s.platform.db.query<{ calls: string }>('select calls::text as calls from subagents_runs')
  const kept = rows.map(({ calls }) => calls).join()
  assert.match(kept, /has the work/)
  for (const word of [ID, TASK, 'Prices']) assert.ok(!kept.includes(word), word)
})

test('a chat that is deleted leaves nothing of its answers behind, and another chat keeps its own', async () => {
  const { s, main } = await family()
  const other = await asker(s, { sessionId: 'main-other', requestId: 'other' })
  for (const one of [main, other]) await call(s, one, 'message_chat', { messages: [{ ...WORK.messages[0], message: `${TASK} for ${one.sessionId}` }] })
  await s.write('agentSessions', main.sessionId, null)
  await calm(s)
  const { rows } = await s.platform.db.query<{ session: string; isEmpty: boolean }>(`select session_id as session, calls = '{}' as "isEmpty" from subagents_runs where session_id = any($1)`, [[main.sessionId, other.sessionId]])
  assert.deepEqual(new Map(rows.map(({ session, isEmpty }) => [session, isEmpty])), new Map([[main.sessionId, true], [other.sessionId, false]]))
})

test('the same id at one moment on two servers is one effect with one answer, for each tool that acts', async t => {
  const { s, main, sub } = await family()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const ROUNDS = 8
  for (let i = 0; i < ROUNDS; i++) {
    const id = i.toString(16).padStart(32, '0')
    const twice = async (name: string, input: object, as = id) => {
      const [one, two] = await Promise.all([call(s, main, name, input, as), call(other, main, name, input, as)])
      assert.equal(one, two, name)
      return one
    }
    const text = `${TASK} ${i}`
    assert.match(await twice('message_chat', { messages: [{ chat: PRICES, message: text, kind: 'work' }] }), /has the work/)
    assert.match(await twice('message_chat', { messages: [{ chat: 'A1', message: text }] }), /has its next task/)
    assert.match(await twice('start_subagent', { subagents: [{ key: `part-${i}`, title: 'Part', task: text }] }), /Part/)
    const { rows } = await s.platform.db.query<{ session: string; number: number }>('select session_id as session, number from subagents_starts where not is_next order by n desc limit 1')
    assert.match(await twice('stop_subagent', { chat: `A${rows[0]!.number}` }), /is stopped/)
    assert.match(await twice('stop_subagent', { chat: 'A1' }), /is stopped/)
    await settle(s, other)
    for (const session of [TO, sub.session, rows[0]!.session]) assert.equal((await turnsIn(s.platform.db, s.me, session)).filter(({ message }) => message === text).length, 1, session)
    await s.runs.stop(s.me, (await last(s)).id as RunId)
    await settle(s, other)
  }
})

test('the tools that act say that their id may come again, and a tool says so only when it is told to', async () => {
  const { s, main } = await workplace()
  const res = await s.call(main.tools!.path, main.tools!.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const { result: { tools } } = await res.json() as { result: { tools: { name: string; annotations: { readOnlyHint: boolean; idempotentHint?: boolean }; _meta?: Record<string, unknown> }[] } }
  assert.deepEqual(tools.filter(({ _meta: meta }) => meta?.['legan/repeats'] === 'same-id').map(({ name }) => name).toSorted(), ['message_chat', 'start_subagent', 'stop_subagent'])
  assert.deepEqual(tools.filter(({ annotations }) => !annotations.readOnlyHint).map(({ name }) => name).toSorted(), ['message_chat', 'start_subagent', 'stop_subagent', 'suggest_move'])
  assert.ok(tools.every(({ annotations }) => !('idempotentHint' in annotations)))
  assert.deepEqual(tools.flatMap(({ name, _meta: meta }) => (meta?.['legan/files'] ? [[name, meta['legan/files']]] : [])).toSorted(), [['message_chat', 'messages'], ['start_subagent', 'subagents']])
  const plain = tool('send', 'Send it', { reads: false, input: z.strictObject({}), use: async () => 'sent' })
  assert.ok(!JSON.stringify(await answerTools(JSON.stringify({ id: 1, method: 'tools/list' }), [plain])).includes('repeats'))
})

test('a runner that says it sent the files is believed, and any other word or none gives the sentence', async () => {
  const s = await office()
  const main = await asker(s, { inputs: [await s.file('plan.md')] })
  const start = (key: string, more?: Record<string, string>) => call(s, main, 'start_subagent', { subagents: [{ key, title: key, task: TASK, files: ['plan.md'] }] }, null, more)
  assert.match(await start('one'), /plan\.md.* went along as Legan last had it\. If you changed it a moment ago, that change may be missing/)
  assert.match(await start('two', { 'legan-files': 'yes' }), /went along/)
  assert.doesNotMatch(await start('three', { 'legan-files': 'sent' }), /went along/)
})

test('without an id everything goes as before', async () => {
  const s = await office()
  await oldChat(s, TO)
  const main = await asker(s)
  assert.match(await call(s, main, 'message_chat', WORK, null), /has the work/)
  assert.match(await call(s, main, 'message_chat', WORK, null), /nothing was sent twice/)
  await calm(s)
  await ends.failed(s)
  assert.match(await call(s, main, 'message_chat', WORK, null), /has the work/)
})

const kept = async (s: Bench) => JSON.stringify((await s.platform.db.query('select calls from subagents_runs')).rows)
const both = ['ask', 'review', 'work'] as const
type Kind = (typeof both)[number]
const wordsOf = (kind: Kind) => (kind === 'review' ? TEXT : SAYS[kind])
const asks = (kind: Kind) => ({ messages: [{ chat: PRICES, message: wordsOf(kind), kind }] })

for (const kind of both) test(`${kind} that needs a yes: the same id asks the person once, and after the yes it gives the first answer again and sends nothing more`, async () => {
  const stored = kind === 'work' ? 'work' : 'ask'
  const t = await agreeing()
  const first = await call(t.s, t.main, 'message_chat', asks(kind))
  assert.match(first, /^The person has to agree first/)
  assert.equal(await call(t.s, t.main, 'message_chat', asks(kind)), first)
  assert.deepEqual([await t.states(), (await t.open()).length], [[`${stored} open`], 1])
  const answers = await kept(t.s)
  assert.match(answers, /agree first/)
  assert.ok(!answers.includes(wordsOf(kind)) && !answers.includes('How much is it'))
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  const sentOnce = async () => (kind !== 'work' ? t.copies() : (await t.there()).filter(message => message === SAYS.work).length)
  assert.equal(await sentOnce(), 1)
  assert.equal(await call(t.s, t.main, 'message_chat', asks(kind)), first)
  if (kind === 'work') await ends.failed(t.s)
  assert.equal(await call(t.s, t.main, 'message_chat', asks(kind)), first)
  assert.deepEqual([await sentOnce(), await t.states()], [1, [`${stored} sent`]])
})

test('a message that needs a yes, with the same id at one moment on two servers, opens one request with one answer', async one => {
  const t = await agreeing()
  const other = await beside(t.s)
  one.after(() => other.platform.close())
  const [first, second] = await Promise.all([call(t.s, t.main, 'message_chat', asks('work')), call(other, t.main, 'message_chat', asks('work'))])
  assert.match(first, /^The person has to agree first/)
  assert.equal(second, first)
  assert.deepEqual(await t.states(), ['work open'])
})

test('a request taken back: the same id says so again, and leaves a request that was opened later', async () => {
  const t = await agreeing()
  await call(t.s, t.main, 'message_chat', asks('work'))
  const back = await call(t.s, t.main, 'stop_subagent', { chat: PRICES }, NEW)
  assert.match(back, /is taken back/)
  assert.match(await call(t.s, t.main, 'message_chat', asks('work'), 'c3'.repeat(16)), /has to agree first/)
  assert.equal(await call(t.s, t.main, 'stop_subagent', { chat: PRICES }, NEW), back)
  assert.deepEqual(await t.states(), ['work gone', 'work open'])
})

test('what needs no yes any more is sent under its own id, and that id then sends nothing twice', async () => {
  const t = await agreeing()
  await call(t.s, t.main, 'message_chat', asks('work'))
  await t.press('yes')
  const more = { messages: [{ chat: PRICES, message: 'And the next one', kind: 'work' }] }
  const first = await call(t.s, t.main, 'message_chat', more)
  assert.match(first, /has the work|waits|line/)
  assert.equal(await call(t.s, t.main, 'message_chat', more), first)
  assert.deepEqual(await t.states(), ['work sent'])
})
