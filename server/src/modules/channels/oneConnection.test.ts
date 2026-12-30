import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { startModules, type ModuleHandle, type Tx } from '../../platform/index.ts'
import { eraseAccount, secondIn, testPlatform, waitFor } from '../../platform/testing/index.ts'
import { holdRuns } from '../runs/testing/chosen.ts'
import { setLockWait } from './process.ts'
import { CLAIM_LEASE_MS } from './queue.ts'
import { an, history, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { inThisOrder, untilWaiting } from './testing/holding.ts'
import { BOT_TOKEN, linkBot, MODULES, OTHER_TOKEN, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const THEIRS = 'Dear team, please send the lease back by Friday.'
const FORWARDED = { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }
const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.txt', file_size: 12 } }
const ANSWER = { reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } }

async function chatting(t: TestContext, thread?: 'on') {
  const s = await setup(t, thread ? { thread } : {})
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  await settleAll(s)
  s.telegramCalls.length = 0
  let date = 1797400000
  const post = async (fields: Record<string, unknown>, after = 60) => {
    date += after
    await postUpdate(s, privateMessage(an, { date, ...fields }))
  }
  const write = async (fields: Record<string, unknown>, after?: number) => {
    await post(fields, after)
    await settleAll(s)
    s.platform.clock.advance(2100)
    await settleAll(s)
  }
  const issues = async () => (await s.records.list<string>(accountId, 'issues')).map(issue => issue.id)
  const comments = async () => (await s.records.list<string>(accountId, 'activity')).flatMap(({ data }) => (data?.['kind'] === 'comment' ? [data['text']] : []))
  const change = async (id: string, data: Record<string, unknown>) => {
    const collection: string = 'issues'
    const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: `change-${id}-${Object.keys(data).join()}`, op: 'patch', collection, id, data }])
    assert.equal(result?.status, 'applied')
  }
  const rows = async (sql: string) => (await s.platform.db.query(sql, [accountId])).rows
  const failed = () => s.platform.logs.filter(line => line['event'] === 'channels.process_failed').map(line => line['error'])
  const holdRecords = (tx: Tx) => s.records.mutate(accountId, 'server:workspace', [], { tx })
  return { s, accountId, headers, computer, post, write, issues, comments, change, rows, failed, holdRecords }
}

async function moreThanOne(s: Setup, work: () => Promise<unknown>): Promise<string[]> {
  const { db } = s.platform
  const { tx } = db
  const inside = new AsyncLocalStorage<true>()
  const more: string[] = []
  db.tx = (run => {
    if (inside.getStore()) more.push('a transaction of its own')
    return tx.call(db, inner => inside.run(true, () => run(inner)))
  }) as typeof db.tx
  try {
    more.push(...(await secondIn(s, work)))
  } finally {
    db.tx = tx
  }
  return more
}

const oneAtATime = (c: Awaited<ReturnType<typeof chatting>>) => async (what: string, fields: Record<string, unknown>, after?: number) => {
  await c.post(fields, after)
  c.s.platform.clock.advance(2100)
  assert.deepEqual(await moreThanOne(c.s, async () => assert.equal(await c.s.handle.processNext(), true)), [], what)
  await settleAll(c.s)
  assert.deepEqual(c.failed(), [], what)
}

test('a chat message is handled over one connection, whatever kind of message it is', async t => {
  const c = await chatting(t)
  const one = oneAtATime(c)
  await one('a new request', { text: 'Write a memo', message_id: 4001 })
  await one('words while that work goes on', { text: 'Make it short' })
  await one('a forward while that work goes on', { text: THEIRS, ...FORWARDED })
  await one('a file while that work goes on', FILE)
  assert.deepEqual(await c.issues(), ['ISS-1'])
  await c.s.handle.recordSent(c.accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  await one('a reply', { text: 'And one page', ...ANSWER })
  await one('words of someone else in a reply', { text: THEIRS, entities: [{ type: 'blockquote', offset: 0, length: THEIRS.length }], ...ANSWER })
  await one('new work', { text: '/new Book the flights' })
  assert.deepEqual(await c.issues(), ['ISS-1', 'ISS-2'])
  await one('a file alone', { ...FILE, ...FORWARDED })
  await one('a forward beside a forward', { text: THEIRS, ...FORWARDED })
  await one('the forward sent with it', { text: 'And the deposit too.', ...FORWARDED }, 1)
  await one('the comment sent with them', { text: 'Draft an answer' }, 1)
  await one('a forward sent with that comment', { text: 'The plan of the house', ...FORWARDED }, 1)
  const newest = (await c.issues()).at(-1) ?? ''
  await c.change(newest, { importedPrivate: true })
  await one('words after a private issue', { text: 'Check the dates' })
  await c.change((await c.issues()).at(-1) ?? '', { status: 'done' })
  await one('words after a closed issue', { text: 'Check the names' })
  assert.deepEqual(await c.issues(), ['ISS-1', 'ISS-2', 'ISS-3'])
  await one('a reply to a message of their own', { text: 'And a summary', reply_to_message: { message_id: 4001, from: { id: an.id, is_bot: false } } })
  assert.deepEqual(await c.rows("select work_item_id as item from channels_inbound where account_id = $1 and payload->'message'->>'text' = 'And a summary'"), [{ item: 'ISS-1' }])
})

test('a forward is handled over one connection too, with its question, its comment and a number that is taken', async t => {
  const c = await chatting(t, 'on')
  const one = oneAtATime(c)
  await one('a forward alone', { text: THEIRS, ...FORWARDED })
  await one('the forward sent with it', { text: 'And the deposit too.', ...FORWARDED }, 1)
  assert.deepEqual(await c.issues(), ['ISS-1'])
  assert.equal((await c.rows("select 1 from channels_inbound where account_id = $1 and waits_for = 'ISS-1' and wordless")).length, 2)
  await c.post({ text: '/new Book the flights' })
  await c.s.platform.db.query("update channels_inbound set planned_item_id = 'ISS-1' where status = 'accepted'")
  assert.deepEqual(await moreThanOne(c.s, () => c.s.handle.processNext()), [])
  assert.deepEqual(await c.issues(), ['ISS-1', 'ISS-2'])
})

const mail = (id: string, more = '') => `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn\r\nFrom: An <an@khachhang.vn>\r\nTo: task@in.legan.app\r\nSubject: Lease\r\nMessage-ID: <${id}@khachhang.vn>\r\n${more}Content-Type: text/plain; charset=UTF-8\r\n\r\nRead the lease ${id}\r\n`

test('a mail that becomes an issue, and one that goes on with it, are each handled over one connection', async t => {
  const c = await chatting(t)
  await sendEmail(c.s, mail('one'))
  assert.deepEqual(await moreThanOne(c.s, () => c.s.handle.processNext()), [])
  await c.s.handle.recordSent(c.accountId, { channel: 'email', workItemId: 'ISS-1', emailMessageId: '<out.1@in.legan.app>' })
  await sendEmail(c.s, mail('two', 'In-Reply-To: <out.1@in.legan.app>\r\n'))
  assert.deepEqual(await moreThanOne(c.s, () => c.s.handle.processNext()), [])
  assert.deepEqual(await c.issues(), ['ISS-1'])
  assert.equal((await c.comments()).length, 1)
})

const breaking = ({ platform: { db } }: Setup, at: RegExp) => {
  const { tx, query } = db
  const checked = (ask: Tx['query']): Tx['query'] => async (sql, params) => {
    if (at.test(sql)) throw new Error('The server stopped here.')
    return ask(sql, params)
  }
  db.query = checked(query.bind(db))
  db.tx = (run => tx.call(db, inner => run({ ...inner, query: checked(inner.query) }))) as typeof db.tx
  return () => void Object.assign(db, { tx, query })
}

test('a message that fails at its last step leaves nothing, and its next try makes one issue, one number and one thread', async t => {
  const c = await chatting(t)
  await c.post({ text: 'Write a memo' })
  const repaired = breaking(c.s, /set waits_for = \$2, wordless/)
  assert.equal(await c.s.handle.processNext(), true)
  repaired()
  assert.deepEqual(c.failed(), ['The server stopped here.'])
  assert.deepEqual(await c.issues(), [])
  assert.deepEqual(await c.rows('select work_item_id from channels_threads where account_id = $1'), [])
  assert.deepEqual(await c.rows("select status, planned_item_id from channels_inbound where account_id = $1 and kind <> 'start'"), [{ status: 'accepted', planned_item_id: null }])
  c.s.platform.clock.advance(CLAIM_LEASE_MS + 1)
  await settleAll(c.s)
  assert.deepEqual(await c.issues(), ['ISS-1'])
  assert.deepEqual(await c.rows('select work_item_id from channels_threads where account_id = $1'), [{ work_item_id: 'ISS-1' }])
  assert.deepEqual(await c.rows("select status, planned_item_id from channels_inbound where account_id = $1 and kind <> 'start'"), [{ status: 'processed', planned_item_id: 'ISS-1' }])
  assert.equal((await c.computer.claim()).length, 1)
})

test('every message is deleted while a forward joins another one: both finish', async t => {
  const c = await chatting(t, 'on')
  await c.write({ text: THEIRS, ...FORWARDED })
  await c.post({ text: 'And the deposit too.', ...FORWARDED }, 1)
  const [first] = await c.rows("select id from channels_inbound where account_id = $1 and waits_for is not null")
  const remove = async () => (await c.s.app.request('/api/bot/entries', { method: 'DELETE', headers: c.headers })).status
  const done = await inThisOrder(c.s.platform, tx => tx.query('select 1 from channels_inbound where id = $1 for update', [first?.['id']]), [remove, () => c.s.handle.processNext()])
  assert.deepEqual([done, c.failed()], [[204, true], []])
})

const KEPT = "select id, status, text_deleted_at is not null as cleared, claim_token, work_item_id, payload from channels_inbound where account_id = $1 order by seq"
const SENT = "select key, status, text_deleted_at is not null as cleared, payload from channels_sends where account_id = $1 order by key"

function pauseAfter({ platform: { db } }: Setup, at: RegExp, act: () => Promise<unknown>): () => boolean {
  const { tx } = db
  let paused = false
  db.tx = (run => tx.call(db, inner => run({
    ...inner,
    query: async (sql, params) => {
      const result = await inner.query(sql, params)
      if (!paused && at.test(sql)) {
        paused = true
        db.tx = tx
        await act()
      }
      return result
    },
  } as Tx))) as typeof db.tx
  return () => paused
}

for (const [first, at] of [
  ['the message is finished just before everything is deleted', /set status = 'processed', work_item_id = \$3/],
  ['everything is deleted just before the message is finished', /^delete from \w+ where account_id = \$1(?: returning .+)?$/],
] as const) test(`${first}: both finish, nothing of the person is left, and another person’s messages stay`, async t => {
  const c = await chatting(t, 'on')
  const { s } = c
  const { db, clock } = s.platform
  const binh = { id: 7000000002, username: 'binh_vn' }
  const other = await signIn(s, 'binh@khachhang.vn')
  await linkBot(s, other.accountId, binh, OTHER_TOKEN)
  const theirs = async (text: string) => postUpdate(s, privateMessage(binh, { text, date: 1797400000 }), OTHER_TOKEN)
  await theirs('/new Write the plan')
  await c.write({ text: THEIRS, ...FORWARDED })
  await theirs('/new Book a room')
  await db.query("update channels_inbound set claimed_until = 'infinity' where account_id = $1 and status = 'accepted'", [other.accountId])
  const left = async (accountId: string, headers: Record<string, string>) => ({ said: await history(s, headers), kept: (await db.query(KEPT, [accountId])).rows, sent: (await db.query(SENT, [accountId])).rows })
  const before = await left(other.accountId, other.headers)
  assert.deepEqual([before.said.length > 1, before.kept.map(row => row['status']).toSorted()], [true, ['accepted', 'ignored', 'processed']])

  await c.post({ text: '/new Write a memo' })
  clock.advance(2100)
  const remove = async () => (await s.app.request('/api/bot/entries', { method: 'DELETE', headers: c.headers })).status
  const finish = () => s.handle.processNext()
  const isFinishing = first.startsWith('the message')
  let second: Promise<unknown> | undefined
  let paused: (() => boolean) | undefined
  if (isFinishing) {
    paused = pauseAfter(s, at, async () => {
      second = remove()
      await untilWaiting(s.platform, 1)
    })
    assert.equal(await finish(), true)
    assert.equal(await second, 204)
  } else {
    const claimed = await s.handle.claimNextInbound()
    assert.ok(claimed)
    const { rows: [issue] } = await db.query<{ item: string }>("select work_item_id as item from channels_inbound where account_id = $1 and work_item_id is not null limit 1", [c.accountId])
    paused = pauseAfter(s, at, async () => {
      second = s.handle.finishInbound(claimed, issue?.item ?? '')
      await untilWaiting(s.platform, 1)
    })
    assert.equal(await remove(), 204)
    await second
  }
  assert.ok(paused?.())
  await settleAll(s)
  assert.deepEqual(c.failed(), [])
  const mine = await left(c.accountId, c.headers)
  assert.deepEqual(mine.said, [])
  assert.ok(mine.kept.length > 2 && mine.kept.every(row => row['cleared'] && !row['claim_token'] && row['status'] !== 'accepted' && JSON.stringify(row['payload']) === '{}'))
  assert.ok(mine.sent.length > 0 && mine.sent.every(row => row['cleared'] && JSON.stringify(row['payload']) === '{}'))
  assert.deepEqual(await left(other.accountId, other.headers), before)
})

const WAITING_THERE = "select waits_for as item, wordless, outcome->>'quiet' as quiet from channels_inbound where account_id = $1 and waits_for is not null order by seq"

async function placedWhileMailJoins({ s, rows, failed }: Awaited<ReturnType<typeof chatting>>, item: string): Promise<void> {
  const { db } = s.platform
  const { tx } = db
  let mailed: Promise<boolean> | undefined
  db.tx = (run => tx.call(db, inner => run({
    ...inner,
    query: async (sql, params) => {
      const result = await inner.query(sql, params)
      if (!mailed && params?.includes(item) && sql.endsWith('order by seq for update')) {
        await rows("update channels_inbound set claimed_until = null where account_id = $1 and channel = 'email'")
        mailed = s.handle.processNext()
        await untilWaiting(s.platform, 1)
      }
      return result
    },
  } as Tx))) as typeof db.tx
  const placed = await s.handle.processNext()
  db.tx = tx
  assert.deepEqual([placed, await mailed, failed()], [true, true, []])
}

test('a mail joins an issue while a forward is placed there: both finish, and the forward gets its question', async t => {
  const c = await chatting(t)
  await c.write({ text: 'Write a memo' })
  await c.s.handle.recordSent(c.accountId, { channel: 'email', workItemId: 'ISS-1', emailMessageId: '<out.1@in.legan.app>' })
  await sendEmail(c.s, mail('two', 'In-Reply-To: <out.1@in.legan.app>\r\n'))
  await c.rows("update channels_inbound set claimed_until = 'infinity' where account_id = $1 and channel = 'email'")
  await c.write({ text: THEIRS, ...FORWARDED })
  await c.post({ text: 'And the deposit too.', ...FORWARDED }, 1)
  c.s.platform.clock.advance(2100)
  await placedWhileMailJoins(c, 'ISS-1')
  assert.deepEqual(await c.issues(), ['ISS-1'])
  assert.deepEqual(await c.rows(WAITING_THERE), [
    { item: 'ISS-1', wordless: false, quiet: null },
    { item: 'ISS-1', wordless: true, quiet: 'false' },
    { item: 'ISS-1', wordless: true, quiet: 'false' },
  ])
})

test('a later mail joins an issue while a forward is placed there: the forward is quiet at first, and gets its question once when the mail goes on without it', async t => {
  const c = await chatting(t)
  await c.write({ text: 'Write a memo' })
  for (const run of await c.computer.claim()) await c.computer.finish(run, 'Done.')
  await settleAll(c.s)
  await c.write({ text: THEIRS, ...FORWARDED })
  await c.s.handle.recordSent(c.accountId, { channel: 'email', workItemId: 'ISS-2', emailMessageId: '<out.2@in.legan.app>' })
  await c.post({ text: 'And the deposit too.', ...FORWARDED }, 1)
  await sendEmail(c.s, mail('two', 'In-Reply-To: <out.2@in.legan.app>\r\n'))
  c.s.platform.clock.advance(2100)
  await placedWhileMailJoins(c, 'ISS-2')
  const forward = { item: 'ISS-2', wordless: true }
  assert.deepEqual(await c.rows(WAITING_THERE), [{ ...forward, quiet: 'true' }])
  const before = texts(c.s).length
  await settleAll(c.s)
  assert.deepEqual([await c.rows(WAITING_THERE), c.failed()], [[{ ...forward, quiet: 'false' }], []])
  const asked = texts(c.s).slice(before)
  assert.equal(asked.length, 1)
  assert.match(asked[0] ?? '', /^Legan added this to ISS-2 .* What should Legan do with it\?/)
})

async function holdOpen({ platform: { db } }: Setup, take: (tx: Tx) => Promise<unknown>): Promise<() => Promise<void>> {
  const { promise: goOn, resolve: letGo } = Promise.withResolvers<void>()
  const { promise: taken, resolve: isTaken, reject } = Promise.withResolvers<void>()
  const held = db.tx(async tx => { await take(tx); isTaken(); await goOn })
  held.catch(reject)
  await taken
  return () => { letGo(); return held }
}

for (const first of ['erase', 'message'] as const) test(`an account is erased while a message goes to its issue, and the ${first} waits first: both finish`, async t => {
  const c = await chatting(t)
  const { s } = c
  await sendEmail(s, mail('erased'))
  await settleAll(s)
  for (const run of await c.computer.claim()) await c.computer.finish(run, 'Done.')
  await settleAll(s)
  await s.machines.revoke(c.accountId, c.computer.machineId)
  await c.write({ text: THEIRS, ...FORWARDED })
  await c.post({ text: 'And the deposit too.', ...FORWARDED }, 1)
  s.platform.clock.advance(2100)
  const platform = await testPlatform({ database: s.platform.database, start: s.platform.clock.now(), channels: s.platform.config.channels })
  t.after(() => platform.close())
  const handles: ModuleHandle[] = startModules(MODULES, platform)
  const jobs: Promise<unknown>[] = []
  const erase = async () => {
    jobs.push(eraseAccount({ db: platform.db, log: platform.log, files: s.platform.files }, handles, c.accountId, { settleMs: 100, stopMs: 0 }))
    await untilWaiting(s.platform, jobs.length)
    const [lock] = await c.rows("select pg_try_advisory_xact_lock_shared(hashtextextended('identity:erasing:' || $1, 0)) as free")
    assert.deepEqual(lock, { free: false })
  }
  const message = async () => {
    jobs.push(s.handle.processNext())
    await untilWaiting(s.platform, jobs.length)
  }
  const holds = [await holdOpen(s, c.holdRecords)]
  try {
    if (first === 'erase') {
      const letRunsGo = await holdOpen(s, tx => holdRuns(tx, c.accountId))
      holds.push(letRunsGo)
      await erase()
      await message()
      await letRunsGo()
    } else {
      await message()
      await erase()
    }
    await waitFor('the erase to reach the message', async () =>
      (await s.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%delete from channels_inbound%'")).rowCount === 1)
  } finally {
    await Promise.all(holds.map(letGo => letGo()))
    await Promise.allSettled(jobs)
  }
  await Promise.all(jobs)
  assert.deepEqual(c.failed(), [])
  assert.deepEqual(await c.issues(), [])
})

async function whileItWaits(c: Awaited<ReturnType<typeof chatting>>, act: (tx: Tx) => Promise<unknown>): Promise<void> {
  let working: Promise<boolean> | undefined
  await c.s.platform.db.tx(async tx => {
    await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`channels:chat:${c.accountId}:${an.id}`])
    working = c.s.handle.processNext()
    while (!(await c.rows("select 1 from channels_inbound where account_id = $1 and claim_token is not null")).length) await sleep(10)
    await act(tx)
  })
  assert.equal(await working, true)
}

const WAITING = "account_id = $1 and claim_token is not null"
for (const [what, sql, failures] of [
  ['is erased', `delete from channels_inbound where ${WAITING}`, 1],
  ['is read by another server', `update channels_inbound set claim_token = 'other' where ${WAITING}`, 1],
  ['is deleted', `update channels_inbound set claim_token = null, status = 'processed', text_deleted_at = received_at where ${WAITING}`, 0],
] as const) {
  test(`a message that ${what} while it waits for its chat writes nothing`, async t => {
    const c = await chatting(t)
    await c.post({ text: 'Write a memo' })
    await whileItWaits(c, tx => tx.query(sql, [c.accountId]))
    assert.deepEqual(await c.issues(), [])
    assert.equal((await c.rows('select 1 from channels_threads where account_id = $1')).length, 0)
    assert.equal(c.failed().length, failures)
  })
}

test('a message waits a short while for its chat and tries again later, and for the issues it waits until they are free', async t => {
  const c = await chatting(t)
  setLockWait(c.s.platform, 400)
  await c.post({ text: 'Write a memo' })
  let working: Promise<boolean> | undefined
  await c.s.platform.db.tx(async tx => {
    await c.holdRecords(tx)
    working = c.s.handle.processNext()
    await sleep(900)
  })
  assert.equal(await working, true)
  assert.deepEqual([await c.issues(), c.failed()], [['ISS-1'], []])
  await c.post({ text: '/new Book the flights' })
  const { promise: held, resolve: letGo } = Promise.withResolvers<void>()
  let holding: Promise<unknown> | undefined
  setTimeout(letGo, 3000).unref()
  await whileItWaits(c, () => new Promise<void>(resolve => {
    holding = c.s.platform.db.tx(async tx => {
      await tx.query(`select 1 from channels_inbound where ${WAITING} for update`, [c.accountId])
      resolve()
      await held
    })
  }))
  letGo()
  await holding
  assert.deepEqual(await c.issues(), ['ISS-1'])
  assert.equal(c.failed().length, 1)
  c.s.platform.clock.advance(CLAIM_LEASE_MS + 1)
  await settleAll(c.s)
  assert.deepEqual(await c.issues(), ['ISS-1', 'ISS-2'])
})

const from = (address: string, raw: string) => raw.replaceAll('an@khachhang.vn', address).replaceAll('=khachhang.vn', `=${address.split('@')[1]}`)

const said = async (s: Setup, headers: Record<string, string>) => JSON.stringify(await history(s, headers))

for (const [first, at] of [
  ['a mail is stored just before everything is deleted', /^\s*insert into \w+ \(id, account_id, key, kind/],
  ['everything is deleted just before a mail is stored', /^delete from \w+ where account_id = \$1(?: returning .+)?$/],
] as const) test(`${first}: the one that came first is whole before the other begins, and another person’s messages stay`, async t => {
  const c = await chatting(t, 'on')
  const { s } = c
  const { db } = s.platform
  const other = await signIn(s, 'binh@khachhang.vn')
  await sendEmail(s, mail('theirs').replaceAll('an@khachhang.vn', 'binh@khachhang.vn'), { from: 'binh@khachhang.vn' })
  await c.write({ text: '/new Write a memo' })
  const left = async (accountId: string, headers: Record<string, string>) => ({ said: await said(s, headers), kept: (await db.query(KEPT, [accountId])).rows, sent: (await db.query(SENT, [accountId])).rows })
  const before = await left(other.accountId, other.headers)
  assert.match(before.said, /"subject":"Lease"/)
  const issues = await c.issues()

  const remove = async () => (await s.app.request('/api/bot/entries', { method: 'DELETE', headers: c.headers })).status
  const receive = async () => (await sendEmail(s, mail('one'))).status
  const isMailFirst = first.startsWith('a mail')
  const [begins, follows] = isMailFirst ? [receive, remove] : [remove, receive]
  let second: Promise<number> | undefined
  const paused = pauseAfter(s, at, async () => {
    second = follows()
    await Promise.race([second, untilWaiting(s.platform, 1).catch(() => {})])
  })
  const done = [await begins(), await second]
  assert.ok(paused())
  assert.deepEqual(done, isMailFirst ? [202, 204] : [204, 202])
  await settleAll(s)
  assert.deepEqual(c.failed(), [])
  const [row] = await c.rows("select status, text_deleted_at is not null as cleared, payload = '{}' as empty from channels_inbound where account_id = $1 and channel = 'email'")
  const isThere = !isMailFirst
  assert.deepEqual([(await said(s, c.headers)).includes('"subject":"Lease"'), row, (await c.issues()).length - issues.length], [isThere, { status: 'processed', cleared: !isThere, empty: !isThere }, isThere ? 1 : 0])
  assert.deepEqual(await left(other.accountId, other.headers), before)
})

test('a mail that the person reads in the conversation waits while everything is deleted, and any other mail goes on', async t => {
  const c = await chatting(t, 'on')
  const { s } = c
  await signIn(s, 'binh@khachhang.vn')
  await sendEmail(s, mail('one'))
  await settleAll(s)
  await s.handle.recordSent(c.accountId, { channel: 'email', workItemId: 'ISS-1', emailMessageId: '<out.1@in.legan.app>' })
  const reply = await s.handle.replyAddress(c.accountId, 'ISS-1')
  const { verifyAddress = '' } = await s.handle.addSender(c.accountId, 'an@congty.vn')
  const ways = [
    ['a new request', mail('new'), {}, 'waits', 202, 'accepted', null],
    ['an answer by its thread', mail('thread', 'In-Reply-To: <out.1@in.legan.app>\r\n'), {}, 'waits', 202, 'accepted', null],
    ['an answer by its address', mail('address'), { to: reply }, 'waits', 202, 'accepted', null],
    ['an answer to a notice', mail('notice'), { to: 'task+n@in.legan.app' }, 'waits', 202, 'ignored', 'answers_notice'],
    ['a mail that came before', mail('one'), {}, 'waits', 200, 'processed', null],
    ['an automatic mail', mail('automatic', 'Auto-Submitted: auto-replied\r\n'), {}, 'goes on', 202, 'ignored', 'automatic'],
    ['a mail that is not proven', mail('unproven').replace('dmarc=pass', 'dmarc=fail'), {}, 'goes on', 202, 'held', 'dmarc'],
    ['a mail from nobody known', from('la@khachhang.vn', mail('stranger')), {}, 'goes on', 202, 'held', 'unknown_sender'],
    ['a mail from nobody known to the address of an issue', from('la@khachhang.vn', mail('stray')), { to: reply }, 'goes on', 202, 'held', 'unknown_sender'],
    ['a mail that proves an address', from('an@congty.vn', mail('proof')), { to: verifyAddress }, 'goes on', 202, 'ignored', 'sender_verified'],
    ['a mail from another person', from('binh@khachhang.vn', mail('other')), {}, 'goes on', 202, 'accepted', null],
  ] as const
  for (const [way, raw, options, does, code, status, reason] of ways) {
    let receiving: Promise<Response> | undefined
    const did = await s.platform.db.tx(async tx => {
      await s.conversation.lock(tx, c.accountId)
      receiving = Promise.resolve(sendEmail(s, raw, options))
      return Promise.race([receiving.then(() => 'goes on'), untilWaiting(s.platform, 1).then(() => 'waits', () => 'neither')])
    })
    const answer = await receiving
    const body = (await answer?.json()) as { status: string; reason: string | null }
    assert.deepEqual([did, answer?.status, body.status, body.reason], [does, code, status, reason], way)
  }
})
