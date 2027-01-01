import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { files as stored } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { needs } from '../needs/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { PAGE, pageQuery, type Page } from './entries.ts'
import { bot, type BotHandle, type NewEntry } from './index.ts'

const AT = new Date('2026-12-16T10:00:00.000Z')
const later = (ms: number) => new Date(AT.getTime() + ms)

async function setup(t: TestContext) {
  let handle: BotHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(bot)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, stored, machines, runs, decks, documents, factory, needs, bot, probe], { start: AT })
  t.after(() => platform.close())
  if (!handle) throw new Error('bot did not start')
  const { accountId, headers } = await testSignIn(app, platform, 'an@khachhang.vn')
  const read = async (before?: string) => {
    const res = await app.request(`/api/bot/history${before ? `?before=${before}` : ''}`, { headers })
    assert.equal(res.status, 200)
    return (await res.json()) as Page
  }
  return { app, platform, db: platform.db, handle, accountId, headers, read }
}

const typed = (key: string, text: string, at: Date = AT, files: Array<{ name: string }> = []): NewEntry => ({ key, kind: 'message', author: 'person', origin: 'own', channel: 'telegram', text, content: { files }, at })
const asked = (key: string, answers: Array<{ id: string; label: string }> | null): NewEntry => ({
  key, kind: 'question', author: 'legan', origin: 'legan', channel: 'app', text: 'The Q4 deck or the client memo?', reason: 'which_item', content: { answers }, expiresAt: later(60_000), at: AT,
})

async function fill(s: Awaited<ReturnType<typeof setup>>, accountId: AccountId, count: number) {
  await s.db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, at, changed_at)
     select $1 || ':' || n, $1, 'm' || n, 'message', 'person', 'own', 'telegram', 'Message ' || n, $2::timestamptz + (n / 3) * interval '1 second', $2 from generate_series(1, $3::int) n`,
    [accountId, AT, count],
  )
}

test('a card changed twice is still one row with its first id and its first place', async t => {
  const { handle, db, accountId, read } = await setup(t)
  const card = (state: string, ms: number) => handle.card(db, accountId, { key: 'work:ABC-12', subkind: 'work', origin: 'legan', channel: 'app', itemId: 'ABC-12', content: { title: 'Client memo', state, next: null }, at: later(ms) })
  const first = await card('working', 0)
  await handle.record(db, accountId, typed('m1', 'Thanks', later(1)))
  assert.deepEqual(await card('waiting', 1000), { id: first.id, version: 2 })
  assert.deepEqual(await card('done', 2000), { id: first.id, version: 3 })
  assert.deepEqual(await card('done', 3000), { id: first.id, version: 3 }, 'the same state again is no change')
  const { entries } = await read()
  assert.deepEqual(entries.map(e => [e.kind, e.id === first.id]), [['message', false], ['card', true]])
  assert.deepEqual([entries[1]?.content, entries[1]?.at, entries[1]?.changedAt], [{ title: 'Client memo', state: 'done', next: null }, AT.toISOString(), later(2000).toISOString()])
})

test('a question answered twice keeps the first answer, and two answers at once count as one', async t => {
  const { handle, db, accountId, read } = await setup(t)
  const answers = [{ id: 'deck', label: 'The Q4 deck' }, { id: 'memo', label: 'The client memo' }]
  const id = await handle.record(db, accountId, asked('q1', answers))
  assert.deepEqual(await handle.answer(db, accountId, id, 'letter', later(1)), { taken: false, why: 'not_allowed', answer: null })
  assert.deepEqual(await handle.answer(db, newId('acct'), id, 'deck', later(1)), { taken: false, why: 'unknown', answer: null })
  assert.deepEqual(await handle.answer(db, accountId, id, 'deck', later(2)), { taken: true })
  assert.deepEqual(await handle.answer(db, accountId, id, 'memo', later(3)), { taken: false, why: 'answered', answer: 'deck' })
  const [entry] = (await read()).entries
  assert.deepEqual([entry?.answer, entry?.answeredAt, entry?.reason], ['deck', later(2).toISOString(), 'which_item'])

  const raced = await handle.record(db, accountId, asked('q2', answers))
  const both = await Promise.all(['deck', 'memo'].map(given => db.tx(tx => handle.answer(tx, accountId, raced, given, later(4)))))
  assert.equal(both.filter(a => a.taken).length, 1)

  const late = await handle.record(db, accountId, asked('q3', answers))
  assert.deepEqual(await handle.answer(db, accountId, late, 'deck', later(60_000)), { taken: false, why: 'expired', answer: null })
})

test('a question for free words takes the message of the person, and an answer rolled back leaves it open', async t => {
  const { handle, db, accountId } = await setup(t)
  const question = await handle.record(db, accountId, asked('q1', null))
  const message = await handle.record(db, accountId, typed('m1', 'Client A', later(1)))
  assert.deepEqual(await handle.answer(db, accountId, question, 'Client A', later(2)), { taken: false, why: 'not_allowed', answer: null }, 'an answer never holds the words')
  await assert.rejects(db.tx(async tx => {
    assert.deepEqual(await handle.answer(tx, accountId, question, message, later(2)), { taken: true })
    throw new Error('the run could not be put in line')
  }))
  assert.deepEqual(await handle.answer(db, accountId, question, message, later(3)), { taken: true })
})

test('the same fact twice makes one entry, and the first words stay', async t => {
  const { handle, db, accountId, read } = await setup(t)
  const id = await handle.record(db, accountId, typed('m1', 'First'))
  assert.equal(await handle.record(db, accountId, typed('m1', 'Second')), id)
  assert.deepEqual((await read()).entries.map(e => e.text), ['First'])
})

test('photos of one album join one entry, and a photo delivered again adds nothing', async t => {
  const { handle, db, accountId, read } = await setup(t)
  await handle.record(db, accountId, { ...typed('album', 'Check these', AT, [{ name: '1.jpg' }]), refs: ['telegram:1:2:3'] })
  const photo = { text: null, files: [{ name: '2.jpg' }], refs: ['telegram:1:2:4'], origin: 'outside' as const, at: later(5) }
  await handle.join(db, accountId, 'album', photo)
  await handle.join(db, accountId, 'album', photo)
  const { entries } = await read()
  assert.deepEqual(entries.map(e => [e.text, e.content, e.origin]), [['Check these', { files: [{ name: '1.jpg' }, { name: '2.jpg' }] }, 'outside']])
  assert.equal((await handle.byRef(db, accountId, ['telegram:1:2:4']))?.id, entries[0]?.id)
})

test('a notice keeps why it came and why it was held back', async t => {
  const { handle, db, accountId, read } = await setup(t)
  await handle.record(db, accountId, { key: 'finished:run_1', kind: 'notice', subkind: 'finished', author: 'legan', origin: 'legan', channel: 'telegram', itemId: 'ABC-14', text: 'Legan: ABC-14 is finished.', reason: 'run_done', at: AT })
  await handle.holdBack(db, accountId, 'finished:run_1', 'quiet_hours')
  const [entry] = (await read()).entries
  assert.deepEqual([entry?.kind, entry?.subkind, entry?.reason, entry?.heldBack, entry?.itemId], ['notice', 'finished', 'run_done', 'quiet_hours', 'ABC-14'])
})

test('the database refuses text on a card, own words by Legan, and an answer without its time', async t => {
  const { db, accountId } = await setup(t)
  const insert = (columns: string, values: string) => db.query(`insert into bot_entries (id, account_id, key, channel, at, changed_at, ${columns}) values ('ent_x', $1, 'x', 'email', now(), now(), ${values})`, [accountId])
  await assert.rejects(insert('kind, subkind, author, origin, text', "'card', 'mail', 'person', 'outside', 'The text of a mail'"), /bot_entries_card_text/)
  await assert.rejects(insert('kind, author, origin', "'message', 'legan', 'own'"), /bot_entries_origin/)
  await assert.rejects(insert('kind, author, origin, reason, expires_at, answer', "'question', 'legan', 'legan', 'which_item', now(), 'deck'"), /bot_entries_answer/)
  await assert.rejects(insert('kind, author, origin, reason', "'notice', 'legan', 'legan', 'run_done'"), /bot_entries_subkind/)
})

test('a deleted message leaves its question and the reply to it in place', async t => {
  const { handle, db, accountId, read } = await setup(t)
  const message = await handle.record(db, accountId, { ...typed('m1', 'Make it shorter'), refs: ['telegram:1:2:3'] })
  const question = await handle.record(db, accountId, { ...asked('q1', [{ id: 'deck', label: 'The Q4 deck' }]), belongsTo: message })
  await handle.record(db, accountId, { ...typed('m2', 'The deck', later(1)), repliesTo: ['telegram:1:2:3'] })
  assert.deepEqual((await read()).entries.map(e => e.belongsTo), [message, message, null])
  await db.query('delete from bot_entries where id = $1', [message])
  assert.deepEqual((await read()).entries.map(e => [e.text, e.belongsTo]), [['The deck', null], ['The Q4 deck or the client memo?', null]])
  assert.deepEqual(await handle.answer(db, accountId, question, 'deck', later(2)), { taken: true })
})

test('the history is paged 50 at a time without a gap or a repeat, also after the last row of a page is deleted', async t => {
  const s = await setup(t)
  await fill(s, s.accountId, 120)
  const first = await s.read()
  assert.equal(first.entries.length, PAGE)
  assert.deepEqual([first.entries[0]?.text, first.entries.at(-1)?.text], ['Message 120', 'Message 71'])
  await s.db.query('delete from bot_entries where id = $1', [first.entries.at(-1)?.id])
  const second = await s.read(first.before ?? '')
  const third = await s.read(second.before ?? '')
  assert.deepEqual([second.entries[0]?.text, second.entries.length, third.entries.length, third.entries.at(-1)?.text, third.before], ['Message 70', 50, 20, 'Message 1', null])
})

test('only the signed-in person reads their history, and an unknown place is refused', async t => {
  const { app, platform, handle, db, accountId, headers } = await setup(t)
  await handle.record(db, accountId, typed('m1', 'Private words'))
  assert.equal((await app.request('/api/bot/history')).status, 401)
  const other = await testSignIn(app, platform, 'binh@khachhang.vn')
  assert.deepEqual(await (await app.request('/api/bot/history', { headers: other.headers })).json(), { entries: [], before: null })
  assert.equal((await app.request('/api/bot/history?before=nowhere', { headers })).status, 400)
})

test('with 5,000 messages a page reads as many rows as with 51, through the index', async t => {
  const s = await setup(t)
  const small = newId('acct')
  await fill(s, small, 51)
  await fill(s, s.accountId, 5000)
  await s.db.query('analyze bot_entries')
  type Plan = { 'Node Type': string; 'Index Name'?: string; 'Actual Rows': number; Plans?: Plan[] }
  const scan = async (accountId: AccountId, before: string | null) => {
    const query = pageQuery(accountId, before)
    assert.ok(query)
    const { rows } = await s.db.query<{ 'QUERY PLAN': Array<{ Plan: Plan }> }>(`explain (analyze, format json) ${query.sql}`, query.params)
    let plan = rows[0]?.['QUERY PLAN'][0]?.Plan
    while (plan?.Plans?.[0]) plan = plan.Plans[0]
    return [plan?.['Node Type'], plan?.['Index Name'], plan?.['Actual Rows']]
  }
  const page = await s.read()
  assert.equal(page.entries.length, 50)
  assert.deepEqual(await scan(s.accountId, null), ['Index Scan', 'bot_entries_page', 51])
  assert.deepEqual(await scan(s.accountId, page.before), ['Index Scan', 'bot_entries_page', 51])
  assert.equal((await scan(small, null))[2], 51)
})

test('an entry of Legan that is not sent yet holds its text and whose words it has', async t => {
  const { handle, db, accountId } = await setup(t)
  const kept = async (text: string, outside: boolean, unsent: boolean) => {
    await handle.record(db, accountId, { key: 'line', kind: 'message', author: 'legan', origin: outside ? 'outside' : 'legan', ownOnly: !outside, channel: 'telegram', text, content: { files: [] }, at: AT, unsent })
    return (await db.query("select text, origin, own_only as own, version from bot_entries where key = 'line'")).rows[0]
  }
  assert.deepEqual(await kept('Send it again.', false, true), { text: 'Send it again.', origin: 'legan', own: true, version: 1 })
  assert.deepEqual(await kept('Send “Rent” again.', true, true), { text: 'Send “Rent” again.', origin: 'outside', own: false, version: 2 })
  assert.deepEqual(await kept('Send “Rent” again.', true, true), { text: 'Send “Rent” again.', origin: 'outside', own: false, version: 2 })
  assert.deepEqual(await kept('Send “Rent” again.', false, true), { text: 'Send “Rent” again.', origin: 'legan', own: true, version: 3 })
  assert.deepEqual(await kept('Sent.', true, false), { text: 'Send “Rent” again.', origin: 'legan', own: true, version: 3 })
})

for (const [first, then] of [['a reply', 'a sentence'], ['a sentence', 'a reply']] as const) test(`${first} of Legan that becomes ${then} before it is sent is read later only as a reply`, async t => {
  const { handle, db, accountId } = await setup(t)
  const kept = async (what: typeof first | typeof then) => {
    await handle.record(db, accountId, { key: 'line', kind: 'message', author: 'legan', origin: 'legan', channel: 'telegram', text: 'The same words.', content: { files: [] }, at: AT, unsent: true, apart: what === 'a sentence' })
    return (await db.query("select apart, version from bot_entries where key = 'line'")).rows[0]
  }
  assert.deepEqual(await kept(first), { apart: first === 'a sentence', version: 1 })
  assert.deepEqual(await kept(then), { apart: then === 'a sentence', version: 2 })
  assert.deepEqual(await kept(then), { apart: then === 'a sentence', version: 2 })
})

test('the history shown to the person stays as it is', async t => {
  const { db, accountId, handle, read } = await setup(t)
  const id = await handle.record(db, accountId, asked('q1', null))
  await db.query(`update bot_entries set content = content || '{"usedWeb":true}' where id = $1`, [id])
  assert.deepEqual((await read()).entries[0]?.content, { answers: null })
})
