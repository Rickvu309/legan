import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createDb } from './db.ts'
import { createLog } from './log.ts'
import { createSlowQueries, withoutValues } from './slowQueries.ts'
import { testPlatform, waitFor } from './testing/index.ts'

const VALUE = 'private words'

const full = () => {
  throw new Error('the log is full')
}

function written() {
  const lines: Array<Record<string, unknown>> = []
  const log = createLog({ level: 'debug', write: line => void lines.push(JSON.parse(line) as Record<string, unknown>) })
  return { log, lines, slow: () => lines.filter(line => line['event'] === 'db.slow_query').map(({ ms, query, leftOut }) => ({ ms, query, leftOut })) }
}

async function slowDb(t: TestContext, slowMs: number) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { log, lines, slow } = written()
  const db = createDb(platform.config.databaseUrl, log, { slowMs })
  t.after(() => db.close())
  return { db, lines, slow }
}

test('a slow query is named by its text and time, and a quick one is not', async t => {
  const { db, slow } = await slowDb(t, 250)
  await db.query('select 1')
  await db.query('select pg_sleep($1)', [0.3])
  const lines = slow()
  assert.deepEqual(lines.map(({ query, leftOut }) => ({ query, leftOut })), [{ query: 'select pg_sleep($1)', leftOut: 0 }])
  assert.ok(Number(lines[0]?.ms) >= 250)
})

test('the time a query waits for a lock counts', async t => {
  const { db, slow } = await slowDb(t, 250)
  await db.query('create table held (id int primary key)')
  await db.query('insert into held values (1)')
  const update = 'update held set id = $1'
  const { updating } = await db.tx(async tx => {
    await tx.query('select id from held for update')
    const pending = db.tx(other => other.query(update, [2]))
    await waitFor('the update to wait for the row lock', async () => {
      const result = await db.query("select 1 from pg_stat_activity where datname = current_database() and query = $1 and wait_event_type = 'Lock'", [update])
      return result.rowCount === 1
    }, { during: pending, seen: () => JSON.stringify(slow()) })
    await new Promise(resolve => setTimeout(resolve, 400))
    return { updating: pending }
  })
  await waitFor('the update to finish after the lock is released', updating)
  assert.deepEqual(slow().filter(({ query }) => query === update).map(({ query }) => query), [update])
})

test('no value reaches the log, given beside the query or written into it, also when the query fails', async t => {
  const { db, lines, slow } = await slowDb(t, 0)
  await db.query('create table kept (name text primary key, n int)')
  const asks: Array<[string, unknown[]?]> = [
    ['insert into kept (name) values ($1)', [VALUE]],
    [`insert into kept (name) values ('${VALUE}')`],
    [`insert into kept (name, n) values ('it''s ${VALUE}', 4711)`],
    [`select '${VALUE}`],
    [`select E'it\\'s ${VALUE}'`],
    [`select $$${VALUE}$$`],
    [`select $x$${VALUE}$x$`],
    [`select 1 -- it's ${VALUE}`],
    [`select 1 /* it's */ + '${VALUE}'`],
    [`select '${VALUE}'::int`],
  ]
  let failed = 0
  for (const [sql, params] of asks) {
    await db.query(sql, params).catch(() => void failed++)
    await db.tx(tx => tx.query(sql, params)).catch(() => void failed++)
  }
  assert.ok(failed >= 6)
  assert.ok(slow().length >= 6)
  assert.doesNotMatch(JSON.stringify(lines), /private|words|4711/)
})

test('a query keeps its names and the places of its values, and is cut where its text can’t be told from a value', () => {
  assert.equal(withoutValues(`select "it's", n::int4\n  from kept where name = 'a' and n > 12.5 and id = $1 limit 20`), `select "it's", n::int4 from kept where name = ? and n > ? and id = $1 limit ?`)
  assert.equal(withoutValues("select a->>'key' from kept where b = E'\\'x' and c = 'y'"), 'select a->>? from kept where b = E? [cut]')
})

test('the start and the end of a long query are named, so two with the same columns can be told apart', () => {
  const { log, slow } = written()
  const queries = createSlowQueries(log)
  const columns = Array.from({ length: 80 }, (_, n) => `column_${n}`).join(', ')
  for (const where of ['id = $1', 'account_id = $1']) queries.ended(`select ${columns} from kept where ${where}`, 2000)
  queries.close()
  const texts = slow().map(({ query }) => String(query))
  assert.equal(texts.length, 2)
  assert.ok(texts[0]?.startsWith('select column_0,') && texts[0].endsWith('from kept where id = $1'))
  assert.ok(texts.every(text => text.length < 330))
})

test('one query text is named at most once a minute, with the number left out and the longest of them', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { log, slow } = written()
  const queries = createSlowQueries(log)
  for (const ms of [1500, 4000, 2000]) queries.ended(`select ${ms}`, ms)
  queries.ended('select a from kept', 1200)
  assert.deepEqual(slow(), [{ ms: 1500, query: 'select ?', leftOut: 0 }, { ms: 1200, query: 'select a from kept', leftOut: 0 }])
  t.mock.timers.tick(60_000)
  assert.deepEqual(slow().slice(2), [{ ms: 4000, query: 'select ?', leftOut: 2 }])
  queries.ended('select 7', 3000)
  assert.equal(slow().length, 3)
  t.mock.timers.tick(60_000)
  assert.deepEqual(slow().slice(3), [{ ms: 3000, query: 'select ?', leftOut: 1 }])
  t.mock.timers.tick(60_000)
  queries.ended('select 7', 1100)
  assert.deepEqual(slow().slice(4), [{ ms: 1100, query: 'select ?', leftOut: 0 }])
  queries.ended('select 7', 1300)
  queries.close()
  assert.deepEqual(slow().slice(5), [{ ms: 1300, query: 'select ?', leftOut: 1 }])
})

test('many different slow queries in one minute share one line after the first 200', () => {
  const { log, slow } = written()
  const queries = createSlowQueries(log)
  for (let n = 0; n < 1000; n++) queries.ended(`select a from kept_${n}`, 2000)
  assert.equal(slow().length, 201)
  queries.close()
  assert.deepEqual(slow().slice(201), [{ ms: 2000, query: '[other queries]', leftOut: 799 }])
})

test('a log that cannot be written changes neither the answer nor the error of a query', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const db = createDb(platform.config.databaseUrl, createLog({ write: full }), { slowMs: 0 })
  assert.deepEqual((await db.query('select 1 as n')).rows, [{ n: 1 }])
  assert.deepEqual(await db.tx(async tx => (await tx.query('select 2 as n')).rows), [{ n: 2 }])
  await assert.rejects(db.query('select nothing_here'), /nothing_here/)
  await assert.rejects(db.tx(tx => tx.query('select nothing_here')), /nothing_here/)
  await assert.rejects(db.query(undefined as unknown as string), /null or undefined query/)
  await db.close()
})

test('a log that cannot be written stops nothing when the minute is over', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let tries = 0
  const queries = createSlowQueries({ warn() {
    tries++
    throw new Error('the log is full')
  } })
  for (const ms of [2000, 3000]) queries.ended('select a from kept', ms)
  t.mock.timers.tick(60_000)
  queries.ended('select a from kept', 2000)
  queries.close()
  assert.equal(tries, 3)
})

test('the text of a quick query is not read at all, and a very long one is read only up to its first 20,000 characters', () => {
  const { log, slow } = written()
  const queries = createSlowQueries(log)
  let reads = 0
  const watched = new Proxy(new String('select 1'), {
    get(text, name) {
      reads++
      const value: unknown = Reflect.get(text, name, text)
      return typeof value === 'function' ? value.bind(text) : value
    },
  }) as unknown as string
  queries.ended(watched, 999)
  assert.equal(reads, 0)
  queries.ended(watched, 1000)
  assert.ok(reads > 0)
  const startedAt = performance.now()
  for (const part of ["'", "''a", 'a, ', "'a' ", '1 ', '"', '$1, ', ' ']) {
    const shown = withoutValues(`select '${part.repeat(5_000_000 / part.length)} ${VALUE}`)
    assert.ok(shown.length <= 20_010 && shown.endsWith('[cut]'))
    assert.doesNotMatch(shown, /private/)
  }
  assert.ok(performance.now() - startedAt < 2000)
  assert.equal(slow().length, 1)
  queries.close()
})
