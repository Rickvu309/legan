import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { keptRuns } from '../runs/testing/kept.ts'
import { AT_ONCE, KEY_LIMIT, MESSAGES_PER_REQUEST, PER_REQUEST, TITLE_LIMIT } from './limits.ts'
import type { StartAsk } from './start.ts'
import { bench, open, turn, type Bench } from './testing/bench.ts'

const fill = async (s: Bench, main: string, n: number) => { for (let i = 0; i < n; i++) await s.started(main) }

test('the numbers are three at once, ten for one request, and twenty next messages for one request', () => assert.deepEqual([AT_ONCE, PER_REQUEST, MESSAGES_PER_REQUEST], [3, 10, 20]))

test('a chat has three sub-agents at once, a question counts as at work, and one that ended makes room', async () => {
  const s = await bench()
  const main = await s.main()
  const first = await s.started(main.id)
  await fill(s, main.id, AT_ONCE - 1)
  assert.equal((await s.refused(main.id)).reason, 'too_many_now')
  const spec = await s.works(first.run)
  await s.report(spec, [{ type: 'question', text: 'Which one?' }])
  assert.equal((await s.refused(main.id)).reason, 'too_many_now')
  const answered = await s.started(main.id, { to: first.session, task: 'The first one' })
  assert.equal((await s.refused(main.id, { to: first.session })).reason, 'busy')
  await s.done(await s.works(answered.run))
  await s.started(main.id)
  assert.equal((await s.refused(main.id, { to: first.session })).reason, 'too_many_now')
})

test('each chat has its own room', async () => {
  const s = await bench()
  const [main, other] = [await s.main(), await s.main()]
  await fill(s, main.id, AT_ONCE)
  await s.started(other.id)
})

test('one request of the person starts ten sub-agents, also over the wake-ups of its chat, and the next request starts at none', async () => {
  const s = await bench()
  let main = await s.main({ sessionId: 'talk' })
  const request = main.id
  for (let i = 0; i < PER_REQUEST; i++) {
    if (i === 5) {
      await s.done(main)
      main = await s.main({ sessionId: 'talk', requestId: s.subagents.wakeId(request, '1'), message: 'A sub-agent ended.' })
    }
    await s.done(await s.works((await s.started(main.id)).run))
  }
  assert.equal((await s.refused(main.id)).reason, 'too_many_for_request')
  await s.done(main)
  await s.started((await s.main({ sessionId: 'talk' })).id)
})

test('after a wake-up the words of the person’s request still decide', async () => {
  const s = await bench()
  await s.settings({ agent: 'claude' })
  const first = await s.main({ sessionId: 'talk', message: 'Use Codex' })
  await s.done(first)
  const woken = await s.main({ sessionId: 'talk', requestId: s.subagents.wakeId(first.id, '1'), message: 'A sub-agent ended.' })
  assert.equal((await s.run((await s.started(woken.id, { pick: { agent: 'codex' } })).run)).agent, 'codex')
})

test('a sub-agent starts no sub-agent, also after a person wrote in its chat', async () => {
  const s = await bench()
  const sub = await s.started((await s.main()).id)
  const spec = await s.works(sub.run)
  assert.equal((await s.refused(sub.run)).reason, 'is_subagent')
  await s.done(spec)
  assert.equal((await s.refused((await s.main({ sessionId: sub.session })).id)).reason, 'is_subagent')
})

test('the same key in one chat is the same sub-agent, also at the limit, after the stop, with the switch off and on another server, and in another chat it is a new one', async () => {
  const s = await bench()
  const [main, other] = [await s.main(), await s.main()]
  const first = await s.started(main.id, { key: 'one' })
  await fill(s, main.id, AT_ONCE - 1)
  assert.deepEqual(await s.started(main.id, { key: 'one' }), first)
  assert.notEqual((await s.started(other.id, { key: 'one' })).session, first.session)
  await s.runs.stop(s.me, main.id as RunId)
  turn(s.platform, 'off')
  assert.deepEqual(await s.started(main.id, { key: 'one' }), first)
  const again = await open({ database: s.platform.database })
  try {
    assert.deepEqual(await again.subagents.start(s.me, { run: main.id as RunId, key: 'one', title: 'Part', task: 'Read it' }), { ok: true, subagent: first })
  } finally {
    await again.platform.close()
  }
})

const REFUSES: { name: string; reason: string; main?: Parameters<Bench['main']>[0]; act: (s: Bench, main: string) => Promise<unknown> }[] = [
  { name: 'the setting of the person is off', reason: 'off', act: s => s.settings(null) },
  { name: 'the setting says off', reason: 'off', act: s => s.settings({ on: false }) },
  { name: 'the server switch is off', reason: 'off', act: async s => turn(s.platform, 'off') },
  { name: 'the run has ended', reason: 'stopped', act: async (s, id) => s.done(await s.works(id)) },
  { name: 'the run was stopped', reason: 'stopped', act: (s, id) => s.runs.stop(s.me, id as RunId) },
  { name: 'the chat was deleted', reason: 'not_here', act: async (s, id) => s.write('agentSessions', (await s.run(id)).sessionId, null) },
  { name: 'the chat works on a mail', reason: 'not_here', main: { kind: 'message' }, act: async () => {} },
  { name: 'the run is a Factory chat', reason: 'not_here', main: { factory: { record: null } }, act: async () => {} },
]
for (const { name, reason, main: input, act } of REFUSES) test(`nothing starts and nothing is left when ${name}`, async () => {
  const s = await bench()
  const main = await s.main(input)
  await act(s, main.id)
  const before = await s.chats()
  const answer = await s.refused(main.id)
  assert.equal(answer.reason, reason)
  assert.match(answer.text, /^[A-Z].*\.$/)
  assert.deepEqual(await s.chats(), before)
  assert.equal((await s.platform.db.query('select 1 from subagents_starts')).rows.length, 0)
})

test('a sub-agent that works may finish when the setting goes off', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  await s.settings(null)
  turn(s.platform, 'off')
  await s.done(await s.works(sub.run))
  assert.deepEqual((await s.subagents.list(s.me, main.id as RunId)).map(one => [one.session, one.state, one.goesOn]), [[sub.session, 'done', false]])
})

test('a next message goes only to a sub-agent of the same chat', async () => {
  const s = await bench()
  const sub = await s.started((await s.main()).id)
  await s.done(await s.works(sub.run))
  assert.equal((await s.refused((await s.main()).id, { to: sub.session })).reason, 'unknown')
})

test('a refusal of Runs comes back as an answer, and leaves nothing', async () => {
  const s = await bench()
  const main = await s.main()
  const before = await s.chats()
  assert.deepEqual([(await s.refused(main.id, { task: ' ' })).reason, await s.chats()], ['message_required', before])
})

test('a new chat of a sub-agent names its main chat', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  assert.equal((await s.records.get(s.me, 'agentSessions', sub.session))?.data?.['parent'], (await s.run(main.id)).sessionId)
})

test('next messages have their own number for one request, and take nothing from the ten sub-agents', async () => {
  const s = await bench()
  let main = await s.main({ sessionId: 'talk' })
  const sub = await s.started(main.id)
  await s.done(await s.works(sub.run))
  const send = async () => s.done(await s.works((await s.started(main.id, { to: sub.session })).run))
  await send()
  const earlier = async (n: number, isNext: boolean) => s.platform.db.query(
    `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
     select $1, 'earlier', $4::boolean::text || n, $1, $2, $2, 'sub-' || n, $4::boolean::text || n, 'Part', $4::boolean, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, n, isNext])
  await earlier(PER_REQUEST - 2, false)
  await s.done(await s.works((await s.started(main.id)).run))
  assert.equal((await s.refused(main.id)).reason, 'too_many_for_request')
  await send()
  await earlier(MESSAGES_PER_REQUEST - 3, true)
  await send()
  const answer = await s.refused(main.id, { to: sub.session })
  assert.equal(answer.reason, 'too_many_messages')
  assert.match(answer.text, /already sent 20 next messages/)
  await s.done(main)
  main = await s.main({ sessionId: 'talk' })
  await send()
  assert.equal((await s.platform.db.query('select 1 from subagents_starts where request_run = $1 and not is_next', [main.id])).rows.length, 0, 'a message to an earlier sub-agent is no new one')
})

test('a key that was used before for something else starts and sends nothing', async () => {
  const s = await bench()
  const main = await s.main()
  const [one, two] = [await s.started(main.id, { key: 'one' }), await s.started(main.id, { key: 'two' })]
  for (const sub of [one, two]) await s.done(await s.works(sub.run))
  const next = await s.started(main.id, { key: 'next', to: one.session })
  assert.deepEqual(await s.started(main.id, { key: 'next', to: one.session }), next)
  await s.done(await s.works(next.run))
  const before = (await keptRuns(s.platform.db)).length
  for (const more of [{ key: 'one', to: one.session }, { key: 'two', to: one.session }, { key: 'next' }, { key: 'next', to: two.session }]) {
    const answer = await s.refused(main.id, more)
    assert.equal(answer.reason, 'key_used')
    assert.match(answer.text, /Give a new key/)
  }
  assert.equal((await keptRuns(s.platform.db)).length, before)
})

for (const handled of [false, true]) test(`the key of a sub-agent whose chat the person deleted is refused${handled ? ', also after Legan forgot the link' : ''}`, async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id, { key: 'one' })
  await s.write('agentSessions', sub.session, null)
  if (handled) await s.drain()
  const answer = await s.refused(main.id, { key: 'one' })
  assert.equal(answer.reason, 'deleted')
  assert.match(answer.text, /^The person deleted/)
  if (!handled) assert.equal((await s.refused(main.id, { to: sub.session })).reason, 'deleted')
})

for (const which of ['main', 'sub'] as const) test(`the key of a sub-agent is refused after the ${which} chat was deleted and put back`, async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  const sub = await s.started(main.id, { key: 'one' })
  const id = which === 'main' ? 'talk' : sub.session
  const chat = await s.records.get(s.me, 'agentSessions', id)
  assert.ok(chat?.data)
  await s.write('agentSessions', id, null)
  await s.drain()
  await s.write('agentSessions', id, chat.data)
  await s.drain()
  const before = (await keptRuns(s.platform.db)).length
  const answer = await s.refused(main.id, { key: 'one' })
  assert.equal(answer.reason, 'deleted')
  assert.match(answer.text, /with a new key/)
  assert.equal((await s.refused(main.id, { to: sub.session })).reason, 'unknown')
  assert.equal((await keptRuns(s.platform.db)).length, before)
})

test('half a character in a request is made whole, for a new sub-agent and for its next message', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id, { key: 'one\ud83d', title: 'Part \ud83d', task: 'a\ud83d b 😀' })
  const run = await s.run(sub.run)
  assert.deepEqual([sub.title, run.message], ['Part \ufffd', 'a\ufffd b 😀'])
  assert.deepEqual(await s.started(main.id, { key: 'one\ud83d' }), sub)
  await s.done(await s.works(sub.run))
  const next = await s.started(main.id, { to: sub.session, task: 'c\ude00' })
  assert.equal((await s.run(next.run)).message, 'c\ufffd')
})

const WRONG: [string, Partial<StartAsk>, string][] = [
  ['no title', { title: '  ' }, 'title'], ['a title of two lines', { title: 'One\nTwo' }, 'title'], ['a title that is too long', { title: 'x'.repeat(TITLE_LIMIT + 1) }, 'title'],
  ['a NUL character in the task', { task: 'a\u0000b' }, 'not_text'],
  ['a NUL character in the title', { title: 'a\u0000b' }, 'not_text'], ['a NUL character in a model', { pick: { agent: 'claude', model: 'a\u0000' } }, 'not_text'],
  ['no key', { key: ' ' }, 'key'], ['a key that is too long', { key: 'x'.repeat(KEY_LIMIT + 1) }, 'key'],
]
test('a request that can’t be used is refused with a sentence, and one at the limit starts', async () => {
  const s = await bench()
  const main = await s.main()
  const before = await s.chats()
  for (const [name, more, reason] of WRONG) {
    const answer = await s.refused(main.id, more)
    assert.equal(answer.reason, reason, name)
    assert.match(answer.text, /^[A-Z].*\.$/, name)
  }
  const longest = s.runs.chats.messageLimit
  assert.equal((await s.refused(main.id, { task: 'x'.repeat(longest + 1) })).reason, 'task_too_long')
  assert.deepEqual(await s.chats(), before)
  assert.equal((await s.started(main.id, { title: 'x'.repeat(TITLE_LIMIT), task: 'a \\u0000 b ' + 'x'.repeat(longest - 11), key: 'x'.repeat(KEY_LIMIT) })).title.length, TITLE_LIMIT)
})

test('a request of another chat, and a message that the person did not write, name no AI', async () => {
  const s = await bench()
  await s.settings({ agent: 'claude' })
  const other = await s.main({ message: 'Use Codex' })
  const woken = await s.main({ sessionId: 'talk', requestId: s.subagents.wakeId(other.id, '1'), message: 'A sub-agent ended.' })
  const pick = { agent: 'codex' } as const
  assert.equal((await s.run((await s.started(woken.id, { pick })).run)).agent, 'claude')
  const written = await s.main({ message: 'Use Codex', writtenBy: { by: 'legan' } })
  assert.equal((await s.run((await s.started(written.id, { pick })).run)).agent, 'claude')
})

test('the page learns whether its workspace has sub-agents, and only after a sign-in', async () => {
  const s = await bench()
  const state = async () => (await s.app.request('/api/subagents', { headers: s.person.headers })).json()
  assert.deepEqual(await state(), { on: true })
  turn(s.platform, 'off')
  assert.deepEqual(await state(), { on: false })
  assert.equal((await s.app.request('/api/subagents')).status, 401)
})
