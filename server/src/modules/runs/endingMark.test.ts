import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { migrate, newId, type AccountId, type RunId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { newAccount, setup, type Setup } from './testing/setup.ts'

type Mark = boolean | null
type Taken = { id: RunId; lease: string }

const REFUSED_MARK = 400
const YES = true
const NO = false
const UNKNOWN = null
const given = (mark: Mark) => (mark === null ? {} : { usedWeb: mark })
const HIDDEN = /used_?web/i

const markOf = async (s: Pick<Setup, 'platform'>, id: string): Promise<Mark | undefined> =>
  (await s.platform.db.query<{ used_web: Mark }>('select used_web from runs_runs where id = $1', [id])).rows[0]?.used_web

const setMark = (s: Setup, id: string, mark: Mark) => s.platform.db.query('update runs_runs set used_web = $2 where id = $1', [id, mark])

async function desk(owner: AccountId = newAccount(), s?: Setup) {
  const on = s ?? await setup()
  const { token } = await on.pair(owner)
  const take = async (sessionId = `ses-${randomUUID()}`): Promise<Taken> => {
    const run = await on.start(owner, { sessionId })
    const [spec] = await on.claim(token)
    assert.equal(spec?.id, run.id)
    return { id: run.id, lease: spec!.leaseToken }
  }
  const say = (run: Taken, events: object[]) => on.report(token, run.id, run.lease, events)
  const end = async (run: Taken, mark: Mark, event: object = { type: 'done', text: 'Done.' }) =>
    assert.equal((await say(run, [{ seq: 1, ...event, ...given(mark) }])).status, 200)
  const ended = async (sessionId: string, mark: Mark, event?: object) => {
    const run = await take(sessionId)
    await end(run, mark, event)
    return run.id
  }
  const read = async (id: RunId) => (await on.runs.usedWeb(owner, [id])).get(id)
  return { ...on, accountId: owner, token, take, say, end, ended, read }
}

const ENDINGS = [
  { type: 'done', text: 'Done.' },
  { type: 'question', text: 'Which month?' },
  { type: 'failed', error: 'The agent ended.' },
  { type: 'stopped' },
]

test('every ending keeps the mark its computer sent, and an ending without one has none', async () => {
  const s = await desk()
  for (const event of ENDINGS) {
    for (const mark of [YES, NO, UNKNOWN]) {
      const run = await s.take()
      await s.end(run, mark, event)
      assert.equal(await markOf(s, run.id), mark, `${event.type} ${mark}`)
      assert.equal(await s.read(run.id), mark, `${event.type} ${mark}`)
    }
  }
})

test('a mark that is not true or false is refused with its report, and the run goes on until a right one comes', async () => {
  const s = await desk()
  for (const wrong of ['true', 'yes', 1, 0, null, {}, [true]]) {
    const run = await s.take()
    assert.equal((await s.say(run, [{ seq: 1, type: 'done', text: 'Done.', usedWeb: wrong }])).status, REFUSED_MARK, JSON.stringify(wrong))
    const kept = await s.runs.get(s.accountId, run.id)
    assert.deepEqual([kept?.state, kept?.text, kept?.lastSeq], ['running', null, 0])
    await s.end(run, NO)
    assert.equal(await markOf(s, run.id), NO)
  }
})

test('the mark is stored with the ending or not at all', async () => {
  const s = await desk()
  const run = await s.take()
  const refused = await s.say(run, [{ seq: 1, type: 'done', text: 'Done.', files: ['file_missing'], ...given(YES) }])
  assert.equal(refused.status, 422)
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'running')
  assert.equal(await markOf(s, run.id), UNKNOWN)
  await s.end(run, YES)
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'done')
  assert.equal(await markOf(s, run.id), YES)
})

test('a question that comes after a stop was asked ends the run as stopped and keeps the mark', async () => {
  const s = await desk()
  const run = await s.take()
  await s.runs.stop(s.accountId, run.id)
  await s.end(run, YES, { type: 'question', text: 'Which month?' })
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'stopped')
  assert.equal(await markOf(s, run.id), YES)
})

test('the mark is in no event, no record and no answer to a browser', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const d = await desk(browser.accountId, s)
  for (const event of ENDINGS) {
    const run = await d.take()
    assert.equal((await d.say(run, [{ seq: 1, type: 'text', text: 'Looking.' }, { seq: 2, ...event, ...given(YES) }])).status, 200)
    assert.equal(await markOf(d, run.id), YES)
    const { rows } = await d.platform.db.query<{ data: object }>('select data from runs_events where run_id = $1 order by seq', [run.id])
    assert.equal(rows.length, 2)
    assert.doesNotMatch(JSON.stringify(rows), HIDDEN)
    assert.doesNotMatch(JSON.stringify(await d.runs.get(d.accountId, run.id)), HIDDEN)
    assert.doesNotMatch(JSON.stringify(await d.runs.events(d.accountId, run.id)), HIDDEN)
    for (const path of [`/api/runs/${run.id}`, `/api/runs/${run.id}/events`]) {
      const res = await d.request('GET', path, { headers: browser.headers })
      assert.equal(res.status, 200, path)
      assert.doesNotMatch(await res.text(), HIDDEN)
    }
  }
  assert.doesNotMatch(JSON.stringify((await d.records.snapshot(d.accountId)).records), HIDDEN)
  assert.doesNotMatch(JSON.stringify(await d.outbox()), HIDDEN)
})

test('a run counts with every earlier run of its session, and the strongest mark holds', async () => {
  const s = await desk()
  const cases: [Mark[], Mark][] = [
    [[YES, NO], YES],
    [[NO, YES], YES],
    [[YES, UNKNOWN], YES],
    [[UNKNOWN, YES], YES],
    [[UNKNOWN, NO], UNKNOWN],
    [[NO, UNKNOWN], UNKNOWN],
    [[NO, NO], NO],
    [[NO, UNKNOWN, NO], UNKNOWN],
    [[YES, UNKNOWN, NO], YES],
  ]
  for (const [marks, wanted] of cases) {
    const sessionId = `ses-${randomUUID()}`
    const ids: RunId[] = []
    for (const mark of marks) ids.push(await s.ended(sessionId, mark))
    assert.equal(await s.read(ids.at(-1)!), wanted, JSON.stringify(marks))
    assert.equal(await s.read(ids[0]!), marks[0], 'a later run changes nothing for an earlier one')
  }
})

test('an earlier run that failed, was stopped, asked or was left out of the new prompt counts too', async () => {
  const s = await desk()
  for (const event of ENDINGS) {
    const sessionId = `ses-${randomUUID()}`
    const first = await s.ended(sessionId, YES, event)
    const run = await s.take(sessionId)
    await s.platform.db.query('update runs_runs set without = array[$2] where id = $1', [run.id, first])
    await s.end(run, NO)
    assert.equal(await s.read(run.id), YES, event.type)
  }
})

test('a run that was stopped before a computer took it leaves the marks after it as they are', async () => {
  const s = await desk()
  const sessionId = `ses-${randomUUID()}`
  const waiting = await s.start(s.accountId, { sessionId })
  await s.runs.stop(s.accountId, waiting.id)
  assert.equal(await s.read(await s.ended(sessionId, NO)), NO)
})

test('one read answers for the runs it names, each within its own session and account', async () => {
  const s = await desk()
  const [yes, no, none] = [await s.ended('ses-a', YES), await s.ended('ses-b', NO), await s.ended('ses-c', UNKNOWN)]
  const other = await desk(newAccount(), s)
  const theirs = await other.ended('ses-a', NO)
  assert.deepEqual([...await s.runs.usedWeb(s.accountId, [no, yes, none, theirs, newId('run') as RunId])].toSorted(), [[yes, YES], [no, NO], [none, UNKNOWN]].toSorted())
  assert.deepEqual([...await other.runs.usedWeb(other.accountId, [theirs, yes])], [[theirs, NO]])
  assert.equal((await s.runs.usedWeb(s.accountId, [])).size, 0)
})

test('a session with 500 earlier runs is read with one query', async t => {
  const s = await desk()
  const sessionId = `ses-${randomUUID()}`
  const first = await s.ended(sessionId, NO)
  await s.platform.db.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, claimed_by, used_web)
     select 'run_many_' || i, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, claimed_by, false from runs_runs, generate_series(1, 499) as i where id = $1`,
    [first],
  )
  const last = await s.ended(sessionId, NO)
  const own = new AsyncLocalStorage<boolean>()
  const query = s.platform.db.query.bind(s.platform.db)
  let asked = 0
  t.mock.method(s.platform.db, 'query', (sql: string, params?: readonly unknown[]) => {
    if (own.getStore()) asked++
    return query(sql, params)
  })
  assert.deepEqual([...await own.run(true, () => s.runs.usedWeb(s.accountId, [last, first]))].toSorted(), [[last, NO], [first, NO]].toSorted())
  assert.equal(asked, 1)
  await setMark(s, 'run_many_250', YES)
  assert.deepEqual([await s.read(last), await s.read(first)], [YES, NO])
})

test('the same run given out again after its conversation is gone starts without a mark', async () => {
  const s = await desk()
  const sessionId = `ses-${randomUUID()}`
  const first = await s.take(sessionId)
  assert.equal((await s.say(first, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }, { seq: 2, type: 'done', text: 'Noted.', ...given(NO) }])).status, 200)
  const run = await s.take(sessionId)
  assert.equal((await s.say(run, [{ seq: 1, type: 'failed', reason: 'conversation_gone', error: 'Gone', ...given(YES) }])).status, 200)
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'queued')
  assert.equal(await markOf(s, run.id), UNKNOWN)
  const [again] = await s.claim(s.token)
  assert.equal(again?.id, run.id)
  assert.equal(await markOf(s, run.id), UNKNOWN)
  await s.end({ id: run.id, lease: again!.leaseToken }, NO)
  assert.equal(await markOf(s, run.id), UNKNOWN)
})

test('an ending that comes late keeps its mark and never lowers one that is there', async () => {
  const s = await desk()
  const late = async (before: Mark, mark: Mark, event: object) => {
    const sessionId = `ses-${randomUUID()}`
    const run = await s.take(sessionId)
    assert.equal((await s.say(run, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'lost')
    const newer = await s.start(s.accountId, { sessionId })
    await setMark(s, run.id, before)
    assert.equal((await s.say(run, [{ seq: 2, ...event, ...given(mark) }])).status, 200)
    assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'lost')
    assert.equal(await s.read(run.id), await markOf(s, run.id))
    const { rows } = await s.platform.db.query<{ late: object }>('select late from runs_runs where id = $1', [run.id])
    assert.match(JSON.stringify(rows), /"end"/)
    assert.doesNotMatch(JSON.stringify(rows), HIDDEN)
    await s.runs.stop(s.accountId, newer.id)
    return markOf(s, run.id)
  }
  for (const event of ENDINGS) for (const mark of [YES, NO, UNKNOWN]) assert.equal(await late(UNKNOWN, mark, event), mark, `${event.type} ${mark}`)
  for (const mark of [YES, NO, UNKNOWN]) assert.equal(await late(YES, mark, ENDINGS[0]!), YES, `yes, then ${mark}`)
  assert.equal(await late(NO, YES, ENDINGS[0]!), YES)
  assert.equal(await late(NO, UNKNOWN, ENDINGS[0]!), UNKNOWN)
})

test('runs written before web tracking or by the earlier server have no mark and no recorded reassignment', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-runs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !(from.endsWith('.sql') && /used_web|given_again/i.test(readFileSync(from, 'utf8'))) })
  await migrate(platform.db, [{ name: 'runs', migrations: pathToFileURL(`${dir}/`) }])
  const insert = (ids: string[]) => platform.db.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at)
     select id, 'acct', 'ses', 'claude', 'Do it', 'Do it', '[]', 'task-1', 'done', now() from unnest($1::text[]) as id`,
    [ids],
  )
  await insert(['old-1', 'old-2'])
  const rows = async () => (await platform.db.query<Record<string, unknown>>("select * from runs_runs where id like 'old%' order by id")).rows
  const before = await rows()
  await migrate(platform.db, [{ name: 'runs', migrations: all }])
  assert.deepEqual(await rows(), before.map(row => ({ ...row, used_web: null, given_again: false })))
  await insert(['new-1'])
  const defaults = await platform.db.query('select used_web, given_again from runs_runs where id = $1', ['new-1'])
  assert.deepEqual(defaults.rows, [{ used_web: null, given_again: false }])
})
