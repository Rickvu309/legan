import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startModules, type ModuleHandle } from '../../platform/index.ts'
import { countAccount, eraseAccount, outboxMessages, testPlatform } from '../../platform/testing/index.ts'
import { chat, CLAUDE, MODULES } from './testing/chat.ts'

async function erasing(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  await c.write('What is waiting for the lease?')
  c.at(1000)
  await c.handle.look()
  const [run] = await computer.poll()
  assert.ok(run)
  assert.equal(await computer.report(run, [{ type: 'started' }, { type: 'textDelta', text: 'The lease' }]), 200)
  await c.write('And for the memo?')
  assert.deepEqual(await c.states(), ['running', 'waiting'])
  const own = await testPlatform({ database: c.platform.database, start: c.platform.clock.now() })
  t.after(() => own.close())
  const handles: ModuleHandle[] = startModules(MODULES, own)
  const erase = (stopMs: number) => eraseAccount({ db: own.db, log: own.log, files: c.platform.files }, handles, c.accountId, { settleMs: 0, stopMs })
  const left = async () => (await countAccount(own, handles, c.accountId)).rows
  return { c, computer, run, erase, left }
}

test('an erase stops the running turn on its computer, starts no other turn, leaves nothing, and refuses a late report', async t => {
  const { c, computer, run, erase, left } = await erasing(t)
  const erased = erase(20_000)
  let told: string[] = []
  for (const end = Date.now() + 10_000; !told.length && Date.now() < end; ) {
    c.at(6000)
    await c.handle.look()
    const commands = await computer.commands([run.id])
    assert.deepEqual(commands.filter(command => command.type === 'run'), [])
    told = commands.flatMap(command => (command.type === 'stop' ? [command.runId] : []))
  }
  assert.deepEqual(told, [run.id])
  assert.deepEqual(await c.states(), ['stopped', 'stopped'])
  assert.equal(await computer.report(run, [{ seq: 3, type: 'stopped' }]), 200)
  await erased
  assert.deepEqual(await left(), {})
  assert.equal(await computer.report(run, [{ seq: 4, type: 'done', text: 'Too late', files: [] }]), 401)
  await c.handle.look()
  assert.deepEqual(await left(), {})
  assert.deepEqual(await c.said(), [])
})

test('an erase does not wait for a computer that never answers, and its late report writes nothing', async t => {
  const { c, computer, run, erase, left } = await erasing(t)
  await erase(0)
  assert.equal(await computer.report(run, [{ seq: 3, type: 'done', text: 'Too late', files: [] }]), 401)
  await c.handle.look()
  assert.deepEqual(await left(), {})
})

const TABLES = ['bot_entries', 'bot_notice_people', 'bot_notice_signals', 'bot_notice_stops', 'bot_notice_told', 'bot_notice_waits', 'bot_people', 'bot_turns'] as const

async function withEveryRow(t: TestContext) {
  const s = await erasing(t)
  const { db, clock } = s.c.platform
  await db.query('insert into bot_notice_people (account_id, look_at) values ($1, $2) on conflict do nothing', [s.c.accountId, clock.now()])
  await db.query('insert into bot_people (account_id) values ($1) on conflict do nothing', [s.c.accountId])
  await db.query("insert into bot_notice_signals (run_id, account_id, look_at) values ('run_signalled', $1, $2)", [s.c.accountId, clock.now()])
  await db.query("insert into bot_notice_stops (token_hash, account_id, channel, created_at) values ('own', $1, 'email', $2)", [s.c.accountId, clock.now()])
  await db.query("insert into bot_notice_told (account_id, fact, entry_id, kind, at) select account_id, 'run:one', id, 'failed', at from bot_entries where account_id = $1 limit 1", [s.c.accountId])
  await db.query("insert into bot_notice_waits (entry_id, account_id, need_id, until) select id, account_id, 'run:one', 'evening' from bot_entries where account_id = $1 limit 1", [s.c.accountId])
  const rows = async (of: string = s.c.accountId) => Object.fromEntries(await Promise.all(TABLES.map(async table => [table, (await db.query(`select 1 from ${table} where account_id = $1`, [of])).rowCount] as const)))
  const before = await rows()
  assert.deepEqual(TABLES.filter(table => !before[table]), [], 'every table holds a row of the account')
  return { ...s, rows, before }
}

const looksForADay = async ({ handle, platform, at }: Awaited<ReturnType<typeof erasing>>['c']) => {
  for (let hour = 0; hour < 25; hour++) {
    at(60 * 60_000)
    await handle.lookAtNotices()
    await platform.outbox.drain()
  }
}

test('an erase takes every row the bot keeps of an account, and no timer or late signal writes a new one', async t => {
  const { c, erase, left, rows } = await withEveryRow(t)
  await erase(0)
  assert.deepEqual(await rows(), Object.fromEntries(TABLES.map(table => [table, 0])))
  await c.db.tx(tx => c.platform.outbox.add(tx, 'runs.changed.bot', 'late', { accountId: c.accountId, runId: 'run_late' }))
  await c.platform.outbox.drain()
  await looksForADay(c)
  assert.deepEqual(Object.values(await left()), [1], 'only the late signal itself')
  const late = (await outboxMessages(c.platform)).filter(message => message.topic === 'runs.changed.bot')
  assert.deepEqual(late.map(message => [message.delivered, message.payload]), [[true, { accountId: c.accountId, runId: 'run_late' }]])
})

test('a timed look that finds no account deletes, writes and sends nothing, and goes on once the account is there', async t => {
  const { c, rows, before } = await withEveryRow(t)
  const move = (from: string, to: string) =>
    c.db.tx(async tx => {
      for (const table of TABLES) await tx.query(`update ${table} set account_id = $2 where account_id = $1`, [from, to])
    })
  await move(c.accountId, 'acct_none')
  c.spoken.length = 0
  await looksForADay(c)
  assert.deepEqual(await rows('acct_none'), { ...before, bot_notice_signals: 0 })
  assert.deepEqual(await rows(), Object.fromEntries(TABLES.map(table => [table, 0])))
  assert.deepEqual(c.spoken, [])
  await move('acct_none', c.accountId)
  await looksForADay(c)
  const { bot_entries: entries = 0, bot_notice_waits: waits } = await rows()
  assert.ok(entries >= (before['bot_entries'] ?? 0))
  assert.equal(waits, 0, 'the daily message handled what waited')
})

test('an erase takes the unsubscribe links of its account and nobody else’s, and nothing else removes one', async t => {
  const { c, erase, left } = await erasing(t)
  const links = async () => (await c.platform.db.query<{ token_hash: string }>('select token_hash from bot_notice_stops order by token_hash')).rows.map(row => row.token_hash)
  for (const [hash, account] of [['own', c.accountId], ['theirs', 'acct_other']]) await c.platform.db.query("insert into bot_notice_stops (token_hash, account_id, channel, created_at) values ($1, $2, 'email', $3)", [hash, account, c.platform.clock.now()])
  c.at(400 * 24 * 60 * 60_000)
  await c.handle.lookAtNotices()
  assert.deepEqual(await links(), ['own', 'theirs'])
  await erase(0)
  assert.deepEqual(await links(), ['theirs'])
  assert.deepEqual(await left(), {})
})
