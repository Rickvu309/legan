import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { BotFound, BotPage } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { partAround, wantedIn } from './searching.ts'
import { AT, chat } from './testing/chat.ts'

async function searching(t: TestContext) {
  const c = await chat(t)
  const find = async (words: unknown, before?: string | null, headers: Record<string, string> = c.headers) => {
    const res = await c.app.request('/api/bot/search', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ words, ...(before && { before }) }) })
    const body = (await res.json()) as BotFound & { error?: { code: string } }
    return { status: res.status, code: body.error?.code, hits: body.hits, before: body.before }
  }
  const texts = async (words: string) => (await find(words)).hits.map(hit => hit.text)
  const page = async (query: string, headers: Record<string, string> = c.headers) => {
    const res = await c.app.request(`/api/bot/history?${query}`, { headers })
    return { status: res.status, ...((await res.json()) as BotPage) }
  }
  const fill = (count: number, text: string, origin = 'own') => c.db.query(
    `insert into bot_entries (id, account_id, key, kind, author, origin, channel, text, content, at, changed_at)
     select 'ent_' || n, $1, 'k' || n, 'message', 'person', case when n % 2 = 0 then $5 else 'own' end, 'telegram', $4 || ' Message ' || n || '.', '{"files":[]}', $2::timestamptz + (n / 3) * interval '1 second', $2 from generate_series(1, $3::int) n`,
    [c.accountId, AT, count, text, origin],
  )
  return { ...c, find, texts, page, fill }
}

const numbers = (page: BotPage) => page.entries.map(entry => Number(entry.id.slice(4)))

const run = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i)

const legan = { author: 'legan', origin: 'legan', channel: 'telegram', at: AT } as const

test('the search finds messages, notices, mails and questions, with and without accents', async t => {
  const c = await searching(t)
  await c.write('Ngân sách quý Đông là 30 triệu')
  await c.write('Ngân sách của họ là 40 triệu', { origin: 'outside' })
  const at = AT
  await c.handle.record(c.db, c.accountId, { ...legan, key: 'n', kind: 'notice', subkind: 'finished', itemId: 'ABC-14', text: 'Bảng ngân sách is finished.', reason: 'run_done' })
  await c.handle.record(c.db, c.accountId, { key: 'm', kind: 'card', subkind: 'mail', author: 'person', origin: 'outside', channel: 'email', itemId: 'ABC-15', content: { subject: 'Về ngân sách', from: { address: 'chi@example.com', name: 'Chi Trần' }, files: ['báo giá.pdf'] }, at })
  await c.handle.record(c.db, c.accountId, { ...legan, key: 'q', kind: 'question', text: 'Which one?', reason: 'which_item', content: { answers: [{ id: 'a', label: 'Bản ngân sách' }] }, expiresAt: new Date(AT.getTime() + 1000) })
  await c.handle.record(c.db, c.accountId, { key: 'f', kind: 'message', author: 'person', origin: 'own', channel: 'telegram', text: null, content: { files: [{ name: 'Ngân sách.xlsx' }] }, at })

  const { hits, before } = await c.find('ngan sach')
  assert.equal(before, null)
  assert.deepEqual(hits.map(hit => [hit.kind, hit.author, hit.origin, hit.itemId, hit.text]), [
    ['message', 'person', 'own', null, 'Ngân sách.xlsx'],
    ['question', 'legan', 'legan', null, 'Which one? Bản ngân sách'],
    ['card', 'person', 'outside', 'ABC-15', 'Về ngân sách Chi Trần chi@example.com báo giá.pdf'],
    ['notice', 'legan', 'legan', 'ABC-14', 'Bảng ngân sách is finished.'],
    ['message', 'person', 'outside', null, 'Ngân sách của họ là 40 triệu'],
    ['message', 'person', 'own', null, 'Ngân sách quý Đông là 30 triệu'],
  ])
  assert.deepEqual(Object.keys(hits[0] ?? {}).toSorted(), ['at', 'author', 'channel', 'id', 'itemId', 'kind', 'origin', 'subkind', 'text'])
  assert.deepEqual(await c.texts('NGÂN SÁCH ĐÔNG'), ['Ngân sách quý Đông là 30 triệu'])
  assert.deepEqual((await c.find('abc-15')).hits.map(hit => hit.itemId), ['ABC-15'])
  assert.deepEqual([await c.texts('bao gia chi'), await c.texts('run_done'), await c.texts('100% _')], [['Về ngân sách Chi Trần chi@example.com báo giá.pdf'], [], []])
})

test('a long text is cut to the part around the hit', async t => {
  const c = await searching(t)
  await c.write(`${'before '.repeat(100)}\nthe hợp đồng\n${'after '.repeat(100)}`)
  const [text = ''] = await c.texts('hop dong')
  assert.match(text, /^….*before the hợp đồng after.*…$/)
  assert.ok(text.length <= 322, `${text.length}`)
})

test('what an answer was given to read is in no search and in no export', async t => {
  const c = await searching(t)
  await c.handle.record(c.db, c.accountId, { ...legan, key: 'said', kind: 'message', text: 'All is well.', content: { files: [], behind: ['SEC-9'] } })
  await c.db.query(`update bot_entries set content = content || '{"given": ["SEC-9"]}'`)
  assert.doesNotMatch(JSON.stringify(await c.history()), /SEC-9/)
  const saved = await (await c.app.request('/api/bot/export', { headers: c.headers })).text()
  assert.deepEqual([await c.texts('SEC-9'), await c.texts('well'), saved.includes('SEC-9')], [[], ['All is well.'], false])
})

test('a word counts once, and a long list of words does not make the search slow', async t => {
  assert.deepEqual(wantedIn('a Á b a'), ['a', 'b'])
  const near = 'one two three four five six seven eight'
  assert.match(partAround(`${near}${' '.repeat(400)}nine`, `${near} nine`.split(' ')), /^one two/)
  const c = await searching(t)
  await c.write(`${near} nine`)
  assert.equal((await c.texts(`${near} nine`)).length, 1)
  assert.deepEqual(await c.texts(`${near} ten`), [])
})

test('what is deleted or corrected is not found, and a fact that holds is', async t => {
  const c = await searching(t)
  const gone = await c.write('Lunch with apples')
  await c.db.query("update bot_entries set item_id = 'ABC-1' where id = $1", [gone])
  assert.equal((await c.app.request(`/api/bot/entries/${gone}`, { method: 'DELETE', headers: c.headers })).status, 200)
  assert.deepEqual((await c.history()).map(entry => entry.subkind), ['deleted'])
  assert.deepEqual([await c.texts('apples'), await c.texts('ABC-1')], [[], []])

  await c.write('Remember: use blue paper')
  assert.equal((await c.texts('blue paper')).length, 2)
  const { facts } = (await (await c.app.request('/api/bot/facts', { headers: c.headers })).json()) as { facts: { id: string }[] }
  await c.app.request(`/api/bot/facts/${facts[0]?.id}/correct`, { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'page-0001', text: 'Use green paper' }) })
  assert.deepEqual([await c.texts('blue'), (await c.texts('green paper')).length], [[], 2])
})

test('correcting one sentence hides that sentence, and the rest of its message is still found and still read', async t => {
  const c = await searching(t)
  const id = await c.write('Meet Chi on Tuesday about the lease. Always use blue paper.')
  await c.db.query("insert into bot_facts (id, account_id, entry_id, text, saved_at) values ('fact_1', $1, $2, 'Always use blue paper.', $3)", [c.accountId, id, AT])
  assert.equal((await c.texts('lease')).length, 1)
  const corrected = await c.app.request('/api/bot/facts/fact_1/correct', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'page-0001', text: 'Always use green paper.' }) })
  assert.equal(corrected.status, 201)
  assert.deepEqual([await c.texts('lease'), await c.texts('blue paper')], [['Meet Chi on Tuesday about the lease. …'], []])
  await c.computer('Office Mac')
  await c.write('What is on Tuesday?')
  c.at(1000)
  const prompt = (await c.next())?.prompt ?? ''
  assert.match(prompt, /about the lease\. …/)
  assert.match(prompt, /green paper/)
  assert.doesNotMatch(prompt, /blue paper/)
})

test('only the signed-in person searches their conversation, and a wrong request is refused', async t => {
  const c = await searching(t)
  const id = await c.write('Private words')
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  assert.deepEqual((await c.find('private', null, other.headers)).hits, [])
  assert.equal((await c.page(`around=${id}`, other.headers)).status, 404)
  assert.equal((await c.find('private', null, {})).status, 401)
  for (const [words, code] of [[' ', 'no_words'], ['\0', 'no_words'], ['a'.repeat(201), 'invalid_search'], [7, 'invalid_search']] as const) assert.deepEqual([(await c.find(words)).status, (await c.find(words)).code], [400, code])
  const long = await c.find('a'.repeat(5000))
  assert.deepEqual([long.status, long.code], [413, 'invalid_search'])
  assert.equal((await c.find('private', 'nowhere')).code, 'invalid_cursor')
  for (const query of ['after=nowhere', `around=${id}&before=1-1`]) assert.equal((await c.page(query)).status, 400, query)
})

test('a search goes on past its first 50, and lands on a message 5,000 back with both directions open', async t => {
  const c = await searching(t)
  await c.fill(5200, 'Note.')
  const first = await c.find('message')
  const second = await c.find('message', first.before)
  assert.deepEqual([first.hits.length, second.hits.length, first.hits[0]?.id, first.hits.at(-1)?.id, second.hits[0]?.id], [50, 50, 'ent_5200', 'ent_5151', 'ent_5150'])

  await c.db.query("update bot_entries set text = 'Ký hợp đồng' where id = 'ent_200'")
  const [hit] = (await c.find('hop dong')).hits
  assert.equal(hit?.id, 'ent_200')
  const landed = await c.page('around=ent_200')
  assert.deepEqual(numbers(landed), run(225, 176))
  const newer = await c.page(`after=${landed.after}`)
  assert.deepEqual(numbers(newer), run(275, 226))
  assert.deepEqual(numbers(await c.page(`before=${landed.before}`)), run(175, 126))
  assert.deepEqual(numbers(await c.page(`before=${newer.before}`)), run(225, 176))

  const atEnd = await c.page('around=ent_5199')
  assert.deepEqual([numbers(atEnd), atEnd.after], [run(5200, 5151), null])
  const atStart = await c.page('around=ent_2')
  assert.deepEqual([numbers(atStart), atStart.before], [run(27, 1), null])
  const [top] = numbers(await c.page(`after=${(await c.page('around=ent_5150')).after}`))
  assert.equal(top, 5200)
})

test('a search among 7,000 messages finds the same ones, half of them from strangers, and asks the database once for each 500', async t => {
  const c = await searching(t)
  await c.fill(7000, 'Cuộc họp về ngân sách và kế hoạch quý. '.repeat(12), 'outside')
  const asked = t.mock.method(c.db, 'query')
  for (const [words, ids, most] of [['message 7000', ['ent_7000'], 15], ['ngan sach', run(7000, 6951).map(n => `ent_${n}`), 1], ['khong co gi', [], 15]] as const) {
    asked.mock.resetCalls()
    assert.deepEqual((await c.find(words)).hits.map(hit => hit.id), ids, words)
    assert.equal(asked.mock.calls.filter(({ arguments: [sql] }) => sql.includes('string_agg')).length, most, words)
  }
})

test('search finds a mail by the address it was sent to, and a notice’s recipient stays with the notice', async t => {
  const c = await searching(t)
  const to = 'fern@example.test'
  const id = await c.handle.record(c.db, c.accountId, { ...legan, key: 'n', kind: 'notice', subkind: 'finished', text: 'Ready.', reason: 'run_done' })
  await c.db.query("update bot_entries set content = jsonb_set(content, '{to}', to_jsonb($2::text)) where id = $1", [id, to])
  const mail = await c.handle.record(c.db, c.accountId, { ...legan, key: 'm', kind: 'card', subkind: 'mail', content: { subject: 'Notes', to, files: [] } })
  assert.deepEqual((await c.find('fern')).hits.map(hit => hit.id), [mail])
  assert.equal((await c.history()).find(entry => entry.id === mail)?.content['to'], to)
})
