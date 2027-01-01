import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MESSAGES_PER_REQUEST } from './limits.ts'
import { beside } from './testing/sideBySide.ts'
import { answered, messageAs, sayAs, scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const messages = (turns: readonly { message: string }[]) => turns.map(({ message }) => message)

test('one call that reaches two servers makes one message, also when the slow server asks after it was read', async t => {
  const { s, main, sub, spec, own } = await scene()
  await s.report(main, [])
  const other = await beside(s)
  t.after(() => other.platform.close())
  const { db } = s.platform
  const { query } = db
  const between: string[] = []
  db.query = (async (sql: string, values?: unknown[]) => {
    const result = await query(sql, values)
    if (!between.length && sql.includes('select calls ->>')) {
      between.push(await messageAs(other, main, 'b', 'First'), await messageAs(other, main, 'c', 'Other'))
      await answered(s, spec, 'ONE')
      await calm(s)
      await s.done((await s.poll(s.desk, { running: [main.id] })).find(({ sessionId }) => sessionId === sub.session)!)
      await calm(s)
    }
    return result
  }) as typeof db.query
  const late = await messageAs(s, main, 'b', 'First')
  db.query = query
  assert.equal(late, between[0])
  assert.deepEqual(messages(await own()), ['Read it', 'First', 'Other'])
})

test('a call that was told “it has this message already” is told the same later, and starts nothing', async () => {
  const { s, main, sub, spec, own } = await scene()
  await s.report(main, [])
  await messageAs(s, main, 'a', 'First')
  await answered(s, spec, 'ONE')
  await calm(s)
  const told = await messageAs(s, main, 'b', 'First')
  assert.match(told, /nothing was sent twice/)
  await s.done((await s.poll(s.desk, { running: [main.id] })).find(({ sessionId }) => sessionId === sub.session)!)
  await calm(s)
  assert.equal(await messageAs(s, main, 'b', 'First'), told)
  assert.deepEqual(messages(await own()), ['Read it', 'First'])
})

test('a slow server gives the answer “it has this message already” that the other one gave, and starts nothing', async t => {
  const { s, main, sub, spec, own } = await scene()
  await s.report(main, [])
  const other = await beside(s)
  t.after(() => other.platform.close())
  await messageAs(s, main, 'a', 'First')
  await answered(s, spec, 'ONE')
  await calm(s)
  const { db } = s.platform
  const { query } = db
  const between: string[] = []
  db.query = (async (sql: string, values?: unknown[]) => {
    const result = await query(sql, values)
    if (!between.length && sql.includes('select calls ->>')) {
      between.push(await messageAs(other, main, 'b', 'First'))
      await s.done((await s.poll(s.desk, { running: [main.id] })).find(({ sessionId }) => sessionId === sub.session)!)
      await calm(s)
    }
    return result
  }) as typeof db.query
  const late = await messageAs(s, main, 'b', 'First')
  db.query = query
  assert.match(late, /has this message already/)
  assert.equal(late, between[0])
  assert.deepEqual(messages(await own()), ['Read it', 'First'])
})

test('a call that was told “it waits already” is told the same after the message was read', async () => {
  const { s, main, sub, spec, own } = await scene()
  await s.report(main, [])
  await messageAs(s, main, 'a', 'First')
  const told = await messageAs(s, main, 'b', 'First')
  assert.match(told, /waits for A1 “Part 1” already/)
  await answered(s, spec, 'ONE')
  await calm(s)
  await s.done((await s.poll(s.desk, { running: [main.id] })).find(({ sessionId }) => sessionId === sub.session)!)
  await calm(s)
  assert.equal(await messageAs(s, main, 'b', 'First'), told)
  assert.deepEqual(messages(await own()), ['Read it', 'First'])
})

test('a question answered with the words of a message that waits leaves that message in its place', async () => {
  const { s, main, session, spec, says, own, newest, line, wakes } = await scene()
  await says('The first')
  await s.report(spec, [{ type: 'question', text: 'Which one?' }])
  assert.match((await says('The first')).text, /has its next task/)
  await s.done(main)
  await answered(s, await newest(), 'ANSWERED')
  await calm(s)
  assert.deepEqual([messages(await own()), await line()], [['Read it', 'The first', 'The first'], ['started']])
  await answered(s, await newest(), 'THEN')
  await calm(s)
  assert.deepEqual([(await wakes()).length, (await s.subagents.waits(s.me, s.me, session))?.goesOn ?? null, await s.runs.line.startsLeft()], [1, null, 0])
})

test('the same stop sent twice gets the same answer, with the message that wasn’t read', async () => {
  const { s, main, says } = await scene()
  await says('Next')
  const stop = () => sayAs(s, main, 'a', 'stop_subagent', { chat: 'A1' })
  const told = await stop()
  assert.match(told, /didn’t read your message that waited for it/)
  assert.equal(await stop(), told)
})

for (const [left, holds] of [[1, 'and the limit holds'], [2, 'and never twice']] as const) test(`a message that starts while the messages are counted counts once, ${holds}`, async t => {
  const { s, main, spec, says, line } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await s.platform.db.query(
    `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
     select $1, 'earlier', 'k' || n, $1, $2, $2, 'sub-' || n, 'r' || n, 'Part', true, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, MESSAGES_PER_REQUEST - left])
  assert.equal((await says('One of the last')).isError, false)
  await answered(s, spec, 'ONE')
  const { db } = s.platform
  const { tx } = db
  let counted = 0
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      const result = await query(sql, values)
      if (/counts_for = \$2 and state <> 'started'|is_next = \$3/.test(sql) && counted++ === 0) await other.runs.line.begin({ order: 'none', owner: s.me, session: spec.sessionId, after: spec.id as never })
      return result
    }) as typeof held.query
    return work(held)
  }, ...more)
  const { text, isError } = await says('One more')
  db.tx = tx
  assert.deepEqual([counted > 0, isError, await line()], [true, left === 1, left === 1 ? ['started'] : ['started', 'waiting']])
  assert.match(text, left === 1 ? /already sent 20 next messages/ : /your message waits for it/)
})
