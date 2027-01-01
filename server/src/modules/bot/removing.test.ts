import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDb, newId, type AccountId, type Queryable } from '../../platform/index.ts'
import { withReplies } from './entries.ts'
import { answered, AT, chat } from './testing/chat.ts'

async function removing(t: Parameters<typeof chat>[0]) {
  const c = await chat(t)
  await c.computer('Office Mac')
  const remove = async (id: string) => assert.ok((await c.app.request(`/api/bot/entries/${id}`, { method: 'DELETE', headers: c.headers })).ok)
  const texts = async () => (await c.history()).map(entry => entry.text)
  const ask = async (text: string) => {
    await c.write(text)
    c.at(1000)
    const turn = await c.next()
    assert.ok(turn)
    return turn
  }
  return { ...c, remove, texts, ask }
}

for (const linked of [true, false]) {
  test(`a reply to /stop goes with the message it names and not with another, and the next prompt has no word of it: ${linked ? 'linked' : 'stored before replies kept the link'}`, async t => {
    const c = await removing(t)
    const other = await c.write('Remember: pears')
    const apples = await c.write('The secret word is apples, nothing else')
    c.at(1000)
    await c.write('/stop')
    await c.said()
    assert.deepEqual((await c.texts()).slice(-2), ['/stop', 'Stopped:\n• My answer to “The secret word is apples, nothing else”'])
    if (!linked) await c.db.query("update bot_entries set content = content - 'quotes' where author = 'legan'")
    await c.remove(other)
    assert.equal((await c.texts()).length, 3)
    await c.remove(apples)
    assert.deepEqual(await c.texts(), ['/stop'])
    assert.doesNotMatch((await c.ask('What is new?')).prompt, /apples/)
  })
}

test('a stored reply to /stop goes with the message it names, however it shortened the words', async t => {
  const c = await removing(t)
  const text = `The secret word is apples 👨‍👩‍👧 ${'x'.repeat(40)} and nothing else at all`
  for (const shown of [`The secret word is apples 👨 👩 👧 ${'x'.repeat(40)} and…`, `The secret word is apples 👨‍👩‍👧 ${'x'.repeat(40)} and…`]) {
    const apples = await c.write(text)
    c.at(1000)
    await c.write('/stop')
    await c.said()
    await c.db.query("update bot_entries set text = $1, content = content - 'quotes' where author = 'legan'", [`Stopped:\n• My answer to “${shown}”`])
    await c.remove(apples)
    assert.deepEqual((await c.texts()).filter(said => said !== '/stop'), [])
  }
})

test('a stored line that ends inside a joined sign goes with the message it names', async t => {
  const c = await removing(t)
  const text = `The secret word is apples ${'x'.repeat(50)} 👍🏽 and nothing else at all`
  const shown = `${text.slice(0, 79)}…`
  assert.ok(shown.endsWith(' 👍…'))
  const apples = await c.write(text)
  c.at(1000)
  await c.write('/stop')
  await c.said()
  await c.db.query("update bot_entries set text = $1, content = content - 'quotes' where author = 'legan'", [`Stopped:\n• My answer to “${shown}”`])
  await c.remove(apples)
  assert.deepEqual((await c.texts()).filter(said => said !== '/stop'), [])
})

test('a reply to a reply goes too, however deep, and no message of the person does', async t => {
  const c = await removing(t)
  const turn = await c.ask('The secret word is apples')
  await c.end(turn.id, answered('Noted, apples.'))
  const answer = (await c.history()).at(-1)
  assert.ok(answer)
  const say = (key: string, author: 'person' | 'legan', text: string, belongsTo: string) =>
    c.handle.record(c.db, c.accountId, { key, kind: 'message', channel: 'app', text, content: { files: [] }, belongsTo, at: c.platform.clock.now(), ...(author === 'legan' ? { author, origin: 'legan' as const } : { author, origin: 'own' as const }) })
  const under = await say('under', 'legan', 'About apples', answer.id)
  await say('deeper', 'legan', 'And about apples', under)
  await say('mine', 'person', 'My own words', answer.id)
  await c.remove(answer.belongsTo ?? '')
  assert.deepEqual(await c.texts(), ['My own words'])
})

test('a question before work, stored before it kept its links, goes with the message it names', async t => {
  const c = await removing(t)
  const apples = await c.write('Buy apples')
  const pears = await c.write('And pears')
  await c.handle.record(c.db, c.accountId, {
    key: 'turn:old:steps', kind: 'question', author: 'legan', origin: 'legan', channel: 'app', text: 'Start “Buy apples And pears”?', reason: 'step',
    content: { answers: [{ id: 'yes', label: 'Do it' }], replies: [] }, belongsTo: pears, expiresAt: new Date(c.platform.clock.now().getTime() + 60_000), at: c.platform.clock.now(),
  })
  await c.remove(apples)
  assert.deepEqual(await c.texts(), ['And pears'])
})

test('a held question goes with one of its messages, and Legan asks again for the others', async t => {
  const c = await chat(t)
  const apples = await c.write('About apples')
  await c.write('About pears')
  c.at(25 * 60 * 60_000)
  const mac = await c.computer('Office Mac')
  await c.handle.look()
  assert.deepEqual((await c.said()).at(-1), 'Still want these answered? Answer yes or no.')
  assert.ok((await c.app.request(`/api/bot/entries/${apples}`, { method: 'DELETE', headers: c.headers })).ok)
  assert.deepEqual((await c.history()).map(entry => entry.text).filter(text => text !== 'About pears'), [])
  c.at(6000)
  await mac.beat()
  await c.handle.look()
  assert.deepEqual(await c.said(), ['Still want these answered? Answer yes or no.'])
  assert.deepEqual(await c.states(), ['waiting'])
})

test('an answer that ends while its message is being deleted goes too', async t => {
  const c = await removing(t)
  const turn = await c.ask('The secret word is apples')
  const { id } = (await c.history()).at(-1) ?? {}
  assert.ok(id)
  let going: Promise<void> | undefined
  await c.db.tx(async tx => {
    await c.handle.ended(tx, c.accountId, turn.id, answered('Noted, apples.'), 'claude')
    going = c.remove(id)
    await new Promise(resolve => setTimeout(resolve, 300))
  })
  await going
  assert.deepEqual(await c.texts(), [])
})

test('deleting a day or the conversation may take longer than an ordinary query, and deleting one message may not', async t => {
  const c = await chat(t)
  const { db } = c.platform
  const entry = await c.write('What is waiting?')
  const day = `/api/bot/days/${c.platform.clock.now().toISOString().slice(0, 10)}?zone=UTC`
  const ordinary = createDb(c.platform.config.databaseUrl, c.platform.log, { queryMs: 200 })
  t.after(() => ordinary.close())
  await db.query("create function slow_delete() returns trigger language plpgsql as 'begin perform pg_sleep(0.4); return null; end'")
  await db.query('create trigger slow_delete before delete on bot_entries for each statement execute function slow_delete()')
  const asked: unknown[] = []
  t.mock.method(db, 'tx', (async (fn, limits) => {
    asked.push(limits?.queryMs)
    return ordinary.tx(fn, limits)
  }) as typeof db.tx)
  const remove = async (path: string) => (await c.app.request(path, { method: 'DELETE', headers: c.headers })).status
  assert.equal(await remove(`/api/bot/entries/${entry}`), 503)
  assert.equal((await c.history()).some(({ id }) => id === entry), true)
  asked.length = 0
  const shown = await c.app.request(day, { headers: c.headers })
  assert.equal(((await shown.json()) as { messages: number }).messages, 1)
  assert.deepEqual(asked, [120_000])
  assert.equal(await remove(day), 200)
  assert.equal((await c.history()).some(({ id }) => id === entry), false)
  await c.write('And the memo?')
  assert.equal(await remove('/api/bot/entries'), 204)
  assert.deepEqual(await c.history(), [])
})

const EACH_WITH_EACH = `with recursive gone as (
    select id, key from bot_entries where account_id = $1 and (id = any($2) or key = any($3))
    union
    select said.id, said.key from gone join bot_entries said on said.account_id = $1 and said.author = 'legan' and (
      said.belongs_to = gone.id or said.content->'replies' ? gone.id or said.content->'quotes' ? gone.id
      or (said.key like 'turn:%' and exists (select 1 from bot_turn_entries m where m.entry_id = gone.id and m.turn_id = split_part(said.key, ':', 2)))))
  select id, key from gone`

type Row = { id: string; account: AccountId; key: string; author: 'person' | 'legan'; content?: Record<string, unknown>; to?: string | null }

const store = (db: Queryable, rows: readonly Row[]) =>
  db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, belongs_to, at, changed_at)
     select id, account, key, 'message', author, case author when 'legan' then 'legan' else 'own' end, 'app', 'Words', content, "to", $2, $2
     from jsonb_to_recordset($1) as row(id text, account text, key text, author text, content jsonb, "to" text)`,
    [JSON.stringify(rows.map(row => ({ ...row, content: row.content ?? {}, to: row.to ?? null }))), AT],
  )

const storeTurns = async (db: Queryable, turns: readonly { id: string; account: AccountId }[], heard: readonly { entry: string; turn: string; account: AccountId }[]) => {
  await db.query("insert into bot_turns (id, account_id, state, channel, first_at, look_at, ended_at) select id, account, 'done', 'app', $2, $2, $2 from jsonb_to_recordset($1) as turn(id text, account text)", [JSON.stringify(turns), AT])
  await db.query('insert into bot_turn_entries (entry_id, turn_id, account_id) select entry, turn, account from jsonb_to_recordset($1) as one(entry text, turn text, account text)', [JSON.stringify(heard)])
}

const sorted = (rows: readonly { id: string; key: string }[]) => rows.map(({ id, key }) => `${id} ${key}`).toSorted()

const nth = (i: number) => `ent_${i}`

function numbers(seed: number): (below: number) => number {
  let last = seed
  return below => {
    last = (last * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((last / 2_147_483_648) * below)
  }
}

test('the replies that go with a message are the same for every conversation, with links of every kind and depth', async t => {
  const { db } = await chat(t)
  const pick = numbers(820)
  const conversations = Array.from({ length: 150 }, (_, n) => {
    const accounts = [newId('acct'), newId('acct')] as const
    const size = 8 + pick(40)
    const id = (i: number) => `ent_${n}_${i}`
    const some = () => id(pick(size))
    const account = (i: number) => accounts[i % 9 === 0 ? 1 : 0]
    const list = () => Array.from({ length: pick(4) }, some)
    const shapes = [list, list, () => some(), () => ({ [some()]: some() }), () => [5, [some()], null, some()], () => null, () => 5]
    const shape = () => shapes[pick(shapes.length)]?.()
    const turns = accounts.flatMap((of, a) => [0, 1, 2, 3].map(i => ({ id: `turn_${n}_${a}_${i}`, account: of })))
    const rows = Array.from({ length: size }).map((_row, i): Row => {
      const author = pick(3) ? 'legan' : 'person'
      const turn = turns[pick(turns.length)]?.id
      return {
        id: id(i),
        account: account(i),
        author,
        key: pick(3) ? `inb_${n}_${i}` : `turn:${turn}:${pick(2) ? 'answer' : 'steps'}:${i}`,
        content: { ...(pick(2) && { replies: shape() }), ...(pick(3) === 0 && { quotes: shape() }) },
        to: pick(4) ? null : some(),
      }
    })
    const heard = rows.flatMap((row, i) => (pick(3) ? [] : [{ entry: row.id, turn: turns[pick(turns.length)]?.id ?? '', account: account(i) }]))
    const asks = Array.from({ length: 4 }, () => ({ account: accounts[0], ids: Array.from({ length: pick(4) }, some), keys: pick(2) ? [rows[pick(size)]?.key ?? ''] : [] }))
    return { rows, turns, heard, asks }
  })
  await store(db, conversations.flatMap(({ rows }) => rows))
  await storeTurns(db, conversations.flatMap(({ turns }) => turns), conversations.flatMap(({ heard }) => heard))
  await db.query('analyze bot_entries')
  let further = 0
  for (const { account, ids, keys } of conversations.flatMap(({ asks }) => asks)) {
    const expected = sorted((await db.query<{ id: string; key: string }>(EACH_WITH_EACH, [account, ids, keys])).rows)
    assert.deepEqual(sorted(await withReplies(db, account, ids, keys)), expected)
    if (expected.length > ids.length + keys.length) further++
  }
  assert.ok(further > 200, `${further} questions found further replies`)
})

test('a reply names its messages in a list, as one id or as the names of an object, and nothing else is a link', async t => {
  const { db, accountId } = await chat(t)
  const legan = (id: string, content: Record<string, unknown>): Row => ({ id, account: accountId, key: id, author: 'legan', content })
  await store(db, [
    { id: 'ent_asked', account: accountId, key: 'inb_asked', author: 'person' },
    { id: 'ent_person', account: accountId, key: 'inb_person', author: 'person', content: { replies: ['ent_asked'] } },
    ...['replies', 'quotes'].flatMap(name => [
      legan(`list_${name}`, { [name]: ['ent_other', 'ent_asked', 'ent_asked'] }),
      legan(`one_${name}`, { [name]: 'ent_asked' }),
      legan(`names_${name}`, { [name]: { ent_asked: true } }),
      legan(`inside_${name}`, { [name]: [['ent_asked'], { ent_asked: true }] }),
      legan(`value_${name}`, { [name]: { id: 'ent_asked' } }),
      legan(`number_${name}`, { [name]: 5 }),
      legan(`nothing_${name}`, { [name]: null }),
    ]),
    legan('elsewhere', { files: ['ent_asked'] }),
  ])
  const found = await withReplies(db, accountId, ['ent_asked'], [])
  assert.deepEqual(found.map(({ id }) => id).toSorted(), ['ent_asked', 'list_quotes', 'list_replies', 'names_quotes', 'names_replies', 'one_quotes', 'one_replies'])
})

test('finding the replies to a long day reads each message of the conversation a few times, however long the day is', async t => {
  const { db, accountId } = await chat(t)
  const size = 3000
  await store(db, Array.from({ length: size }, (_, i): Row =>
    i % 2 ? { id: nth(i), account: accountId, key: `turn:turn_${i}:answer`, author: 'legan', content: { replies: [nth(i - 1)] }, to: nth(i - 1) } : { id: nth(i), account: accountId, key: `inb_${i}`, author: 'person' }))
  await db.query('analyze bot_entries')
  type Plan = { 'Actual Rows': number; 'Actual Loops': number; 'Rows Removed by Filter'?: number; 'Rows Removed by Join Filter'?: number; Plans?: Plan[] }
  const readBy = (plan: Plan): number =>
    (plan['Actual Rows'] + (plan['Rows Removed by Filter'] ?? 0) + (plan['Rows Removed by Join Filter'] ?? 0)) * plan['Actual Loops'] + (plan.Plans ?? []).reduce((sum, one) => sum + readBy(one), 0)
  let plan: Plan | undefined
  const explained: Queryable = {
    async query(sql, params) {
      const { rows } = await db.query<{ 'QUERY PLAN': Array<{ Plan: Plan }> }>(`explain (analyze, format json) ${sql}`, params)
      plan = rows[0]?.['QUERY PLAN'][0]?.Plan
      return { rows: [], rowCount: 0 }
    },
  }
  const day = Array.from({ length: 1000 }, (_, i) => nth(2 * i))
  assert.equal((await withReplies(db, accountId, day, [])).length, 2000)
  await withReplies(explained, accountId, day, [])
  assert.ok(plan)
  const read = readBy(plan)
  assert.ok(read < 20 * size, `${read} rows for ${size} messages`)
})
