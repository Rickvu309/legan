import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { startModules, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import type { StartInput } from './index.ts'
import { createSearch } from './search.ts'
import { rootOf } from './words.ts'
import { bench, joined, SHARED } from './testing/router.ts'
import { MODULES, newAccount, setup } from './testing/setup.ts'
import { writeInside } from './testing/turns.ts'

async function desk(open: 'all' | ReadonlySet<string> = 'all') {
  const jobs: Array<() => unknown> = []
  const s = await setup({ every: (_ms, job) => void jobs.push(job) })
  const person = await testSignIn(s.app, s.platform)
  const me = person.accountId
  const { token } = await s.pair(me)
  s.runs.search.openFor(open)
  let changes = 0
  const change = async (op: 'put' | 'patch' | 'delete', sessionId: string, data?: Record<string, unknown>) => {
    const [result] = await s.records.mutate<string>(me, 'browser', [{ mutationId: `change-${++changes}`, collection: 'agentSessions', id: sessionId, op, ...(data && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  const ask = (sessionId: string, message: string, more: Partial<StartInput> = {}) => s.start(me, { sessionId, message, ...more })
  const end = async (event: Record<string, unknown>, before: Record<string, unknown>[] = []) => {
    s.platform.clock.advance(1000)
    const [spec] = await s.claim(token)
    assert.ok(spec)
    const events = [{ type: 'started' }, ...before, event].map((one, i) => ({ seq: i + 1, ...one }))
    assert.equal((await s.report(token, spec.id, spec.leaseToken, events)).status, 200)
    s.platform.clock.advance(1000)
    return spec
  }
  const colleague = async () => {
    const other = await joined({ ...s, person })
    await s.pair(me, 'Their laptop', 'Ubuntu 24.04', other)
    return other
  }
  const find = (text: string, by: AccountId = me, workspace: AccountId = me) => s.runs.search.look({ workspace, person: by }, text, null, 10)
  const chats = async (text: string) => (await find(text)).map(hit => hit.sessionId)
  const word = async (text: string) => (await s.platform.db.query<{ session_id: string; kind: string }>('select session_id, kind from runs_search where words @@ $1::tsquery order by session_id, kind', [text])).rows.map(row => `${row.session_id} ${row.kind}`)
  const fill = async () => {
    await s.runs.sweep()
    await jobs.at(-1)!()
  }
  const rows = async () => (await s.platform.db.query<{ session_id: string; person_id: string; run_id: string; kind: string }>('select session_id, person_id, run_id, kind from runs_search order by session_id, run_id, kind')).rows
  return { ...s, me, token, change, ask, end, colleague, find, chats, word, fill, rows }
}

test('words are found with and without accents and capitals, in the title, the message and the answer', async () => {
  const s = await desk()
  const run = await s.ask('ses-1', 'Xem lại Báo Cáo của tháng/quý', { title: 'Đơn hàng Hà Nội' })
  await s.end({ type: 'done', text: 'Quyết định: giá là 40 euro, theo LEG-1037.' })
  for (const [text, kind] of [
    ['bao cao', 'message'], ['BÁO CÁO', 'message'], ['báo cáo'.normalize('NFD'), 'message'], ['quy', 'message'],
    ['quyet dinh', 'answer'], ['Giá 40', 'answer'], ['leg-1037', 'answer'],
    ['don hang', 'title'], ['ĐƠN HÀNG', 'title'], ['hà nội', 'title'],
  ] as const) {
    assert.deepEqual((await s.find(text)).map(({ sessionId, runId, kind: where }) => [sessionId, runId, where]), [['ses-1', kind === 'title' ? null : run.id, kind]], text)
  }
  for (const text of ['hoa sen', `' | '`, `=${s.me}=${s.me}`, '\0']) assert.deepEqual(await s.find(text), [], text)
})

test('a chat whose title has the words comes first, then newer chats before older ones', async () => {
  const s = await desk()
  for (const [id, message, title] of [['ses-title', 'Hello', 'Prices'], ['ses-old', 'Old prices', 'One'], ['ses-new', 'New prices', 'Two']] as const) {
    await s.ask(id, message, { title })
    await s.end({ type: 'done', text: 'Done.' })
  }
  assert.deepEqual(await s.chats('prices'), ['ses-title', 'ses-new', 'ses-old'])
  await s.ask('ses-old', 'The prices again')
  assert.deepEqual(await s.chats('prices'), ['ses-title', 'ses-old', 'ses-new'])
})

test('when no text has every word, the chats with the most and the rarest of them come after the exact ones', async () => {
  const s = await desk()
  for (const [id, message, answer] of [
    ['ses-exact', 'We decided about prices', 'Good.'], ['ses-parts', 'What about the prices of March?', 'You decided on 40 euro.'],
    ['ses-other', 'What about lunch?', 'Soup.'], ['ses-else', 'What about dinner?', 'Rice.'], ['ses-none', 'Hello', 'Hi.'],
  ] as const) {
    await s.ask(id, message)
    await s.end({ type: 'done', text: answer })
  }
  assert.deepEqual(await s.chats('decided about prices'), ['ses-exact', 'ses-parts', 'ses-else', 'ses-other'])
  assert.deepEqual(await s.chats('what did we decide about prices'), ['ses-exact', 'ses-parts', 'ses-else', 'ses-other'])
})

test('forms of one English word are one word, and Vietnamese syllables stay as they are', async () => {
  for (const forms of ['price prices priced pricing', 'decide decides decided deciding', 'book books booked booking', 'stop stopped stopping', 'use uses used using', 'make makes making', 'note notes noted', 'reply replies replied', 'box boxes', 'size sizes']) {
    assert.equal(new Set(forms.split(' ').map(rootOf)).size, 1, forms)
  }
  for (const word of 'thue nghe khoe hang thanh nhung chung trong quyet dinh gia ban the xe not status need thing speed string'.split(' ')) assert.equal(rootOf(word), word)
  const s = await desk()
  for (const [id, message, answer] of [
    ['ses-price', 'Compare the offers', 'You decided to keep the price at 40 euro.'], ['ses-venue', 'A place for the party', 'You booked the brewery, the cheapest of three venues.'],
    ['ses-other', 'What did we do about lunch?', 'We ate soup.'], ['ses-gia', 'So sánh giúp mình', 'Bạn đã quyết định giữ giá bán.'],
  ] as const) {
    await s.ask(id, message)
    await s.end({ type: 'done', text: answer })
  }
  for (const [text, chat] of [['what did we decide about prices', 'ses-price'], ['booking a venue', 'ses-venue'], ['quyet dinh ve gia ban', 'ses-gia']] as const) assert.ok((await s.chats(text)).slice(0, 2).includes(chat), text)
})

test('a question is found by its own words and by the text above it', async () => {
  const s = await desk()
  await s.ask('ses-1', 'Plan it')
  await s.end({ type: 'question', text: 'Which venue?' }, [{ type: 'text', text: 'The caterer costs 900.\nLEGAN_QUESTION: Which venue?' }])
  for (const text of ['venue', 'caterer 900']) assert.deepEqual(await s.chats(text), ['ses-1'], text)
})

test('what Legan wrote itself is not in the search', async () => {
  const s = await desk()
  await s.ask('ses-asks', 'Plan it')
  await s.end({ type: 'question', text: 'Which venue?' }, [{ type: 'text', text: 'The caterer costs 900.\nLEGAN_QUESTION: Which venue?' }])
  await s.ask('ses-none', 'Check it')
  await s.end({ type: 'done', text: 'All fine.\n\nLEGAN_QUESTION: none' })
  const noted = await s.ask('ses-note', 'Write a memo')
  await s.platform.db.query('update runs_runs set note = $2 where id = $1', [noted.id, 'Legan left out the giraffe file.'])
  await s.end({ type: 'done', text: 'The memo is ready.' })
  for (const text of ['legan', 'question', 'none', 'giraffe']) assert.deepEqual(await s.word(text), [], text)
  for (const [text, chat] of [['caterer venue', 'ses-asks'], ['all fine', 'ses-none'], ['memo ready', 'ses-note']] as const) assert.deepEqual(await s.chats(text), [chat], text)
})

test('a build is found by its result and by an answer of the person, not by the name of its attempt', async () => {
  const s = await desk()
  await s.change('put', 'wo-1', { title: 'WO-1 Exports', issue: null })
  const work = JSON.stringify({ action: 'build', order: 'o-1', attempt: 1 })
  for (const [id, message, state, result, question] of [['run_1', 'Attempt 1', 'waiting_input', null, 'Which format?'], ['run_2', 'Use commas', 'done', 'The export works.', null], ['run_3', 'Attempt 2', 'done', 'It is faster.', null]] as const) {
    await s.platform.db.query(
      `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, work, kind, result_text, question) values ($1, $2, 'wo-1', 'claude', $3, '', '[]', 'f', $4, now(), $5, 'build', $6, $7)`,
      [id, s.me, message, state, id === 'run_3' ? work.replace('"attempt":1', '"attempt":2') : work, result, question])
  }
  await s.fill()
  assert.deepEqual(await s.word('attempt'), [])
  for (const [text, run] of [['commas', 'run_2'], ['format', 'run_1'], ['export works', 'run_2'], ['faster', 'run_3']] as const) assert.deepEqual((await s.find(text)).map(hit => hit.runId), [run], text)
})

test('a late answer is found', async () => {
  const s = await bench({ router: true })
  s.runs.search.openFor('all')
  const me = s.person.accountId
  const laptop = await s.computer('Laptop')
  const run = await s.start({ pick: { source: SHARED, model: null, machine: laptop.machineId } })
  const [spec] = await s.claim(laptop)
  await s.report(laptop.token, run.id, spec!.leaseToken, [{ seq: 1, type: 'started' }])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.runs.rerun(me, run.id, { requestId: 'again', startedBy: me, pick: { source: SHARED, model: null, machine: laptop.machineId } })
  assert.equal((await s.report(laptop.token, run.id, spec!.leaseToken, [{ seq: 2, type: 'done', text: 'Seven invoices are missing.' }])).status, 200)
  assert.deepEqual((await s.runs.search.look({ workspace: me, person: me }, 'seven invoices', null, 10)).map(hit => hit.runId), [run.id])
})

test('a new title is found at once, the old one no longer', async () => {
  const s = await desk()
  await s.ask('ses-1', 'Hello', { title: 'First name' })
  await s.change('patch', 'ses-1', { title: 'Second name' })
  assert.deepEqual([await s.chats('first'), await s.chats('second')], [[], ['ses-1']])
})

test('a deleted chat is gone from the search at once, also when its work ends later, and is found again when it comes back', async () => {
  const s = await desk()
  await s.ask('ses-1', 'Invoices of March', { title: 'Invoices' })
  await s.end({ type: 'done', text: 'Seven are missing.' })
  await s.ask('ses-1', 'Look again')
  const kept = (await s.records.get(s.me, 'agentSessions', 'ses-1'))!.data as Record<string, unknown>
  await s.change('delete', 'ses-1')
  assert.deepEqual([await s.chats('invoices'), await s.rows()], [[], []])
  await s.end({ type: 'done', text: 'Eight are missing.' })
  await s.fill()
  assert.deepEqual([await s.chats('missing'), await s.rows()], [[], []])
  await s.change('put', 'ses-1', kept)
  await s.fill()
  for (const text of ['invoices', 'march', 'seven', 'eight']) assert.deepEqual(await s.chats(text), ['ses-1'], text)
})

test('only the person who started a chat finds it, and a chat of someone else looks like one that is not there', async () => {
  const s = await desk()
  const other = await s.colleague()
  await s.ask('ses-mine', 'Prices of mine')
  await s.ask('ses-other', 'Prices of the other', { startedBy: other })
  assert.deepEqual(await s.chats('prices'), ['ses-mine'])
  assert.deepEqual((await s.find('prices', other)).map(hit => hit.sessionId), ['ses-other'])
  assert.deepEqual(await s.find('prices', other, other), [])
  assert.deepEqual(await s.find('prices other'), await s.find('prices nowhere'))
})

test('newer chats of another person and of the same person in another workspace change nothing', async () => {
  const s = await desk()
  const other = await s.colleague()
  const owner = await testSignIn(s.app, s.platform)
  const elsewhere = owner.accountId
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: owner.headers, body: { name: 'Elsewhere' } })).status, 201)
  await membersFor(s.platform.db, elsewhere).join(s.me, 'Member')
  await s.pair(elsewhere)
  await s.pair(elsewhere, 'My laptop there', 'Ubuntu 24.04', s.me)
  for (let n = 0; n < 26; n++) {
    await s.ask(`ses-${n % 13}`, `Shared text number${n}`)
    await s.end({ type: 'done', text: 'Shared and fine' })
  }
  const texts = ['shared', 'shared fine', 'shared number3', 'number3', 'number3 nobody', 'number3 number4']
  const look = () => Promise.all(texts.map(text => s.find(text)))
  const before = await look()
  assert.ok(before.every(hits => hits.length))
  for (let n = 0; n < 13; n++) {
    s.platform.clock.advance(1000)
    await s.ask(`ses-other-${n}`, 'Shared number3 number4 fine', { startedBy: other })
    await s.start(elsewhere, { sessionId: `ses-${n}`, message: 'Shared number3 number4 fine', startedBy: s.me })
  }
  assert.deepEqual(await look(), before)
  assert.equal((await s.find('number4', other)).length, 10)
  assert.equal((await s.find('number4', s.me, elsewhere)).length, 10)
  assert.deepEqual(await s.find('shared', elsewhere, elsewhere), [])
})

test('a text needs the right person and workspace in its row, also when its words name the right ones', async () => {
  const s = await desk()
  const { query } = s.platform.db
  for (const id of ['ses-mine', 'ses-person', 'ses-place']) await s.change('put', id, { title: 'Chat' })
  await query(`insert into runs_search (account_id, person_id, session_id, run_id, kind, at, size, words)
    select case when chat = 'ses-place' then $2 else $1 end, case when chat = 'ses-person' then $2 else $1 end, chat, 'run-' || chat || n, 'answer', now() + n * interval '1 second' + case when chat = 'ses-mine' then interval '0' else interval '1 day' end, 20,
      array_to_tsvector(array['=' || $1 || '=' || $1, 'mint', chat || n])
    from unnest(array['ses-mine', 'ses-person', 'ses-place']) chat cross join generate_series(1, 700) n`, [s.me, newAccount()])
  assert.deepEqual(await s.chats('mint'), ['ses-mine'])
  await query("delete from runs_search where run_id not like '%1'")
  assert.deepEqual(await s.chats('mint'), ['ses-mine'])
})

test('a search counts only as many texts of the person as it needs, however many they and others have', async () => {
  const s = await desk()
  const { db } = s.platform
  const { query } = db
  await query(`insert into runs_search (account_id, person_id, session_id, run_id, kind, at, size, words)
    select who, who, 'ses-' || n, 'run-' || who || n, 'answer', now() + n * interval '1 second', 200, array_to_tsvector(array['=' || who || '=' || who, 'mint', 'w' || n % 997, repeat('x', 400)])
    from (select $1::text as who, n from generate_series(1, 30000) n union all select $2, n from generate_series(1, 12000) n) texts order by md5(who || n)`, [newAccount(), s.me])
  await query('analyze runs_search')
  const asked: [string, unknown[]][] = []
  db.query = (sql: string, values: unknown[] = []) => {
    asked.push([sql, values])
    return query(sql, values)
  }
  for (const text of ['w5', 'mint', 'w5 w6 mint']) await s.find(text)
  db.query = query
  const plans = await Promise.all(asked.filter(([sql]) => sql.includes('runs_search')).map(async ([sql, values]) => (await query<{ 'QUERY PLAN': string }>(`explain ${sql}`, values)).rows.map(row => row['QUERY PLAN']).join('\n')))
  assert.ok(plans.length > 5)
  for (const plan of plans) assert.doesNotMatch(plan, /Seq Scan on runs_search|Bitmap Index Scan on runs_search_newest/)
})

test('short names are looked up in one pass, however many they are', async () => {
  const s = await desk()
  for (let n = 1; n <= 4; n++) await s.ask(`ses-${n}`, 'Prices')
  await s.platform.db.tx(async tx => {
    const plans: string[] = []
    const query: Tx['query'] = async (sql, values) => {
      plans.push((await tx.query<{ 'QUERY PLAN': string }>(`explain (analyze) ${sql}`, values)).rows.map(row => row['QUERY PLAN']).join('\n'))
      return tx.query(sql, values)
    }
    const named = await s.runs.search.named({ ...tx, query }, { workspace: s.me, person: s.me }, ['chat-ses1', 'chat-ses2', 'chat-ses3', 'chat-none'])
    assert.deepEqual([...named], [['chat-ses1', ['ses-1']], ['chat-ses2', ['ses-2']], ['chat-ses3', ['ses-3']]])
    assert.equal(plans.length, 1)
    assert.doesNotMatch(plans[0]!, /loops=(?!1\b)/)
  })
})

test('the ids of a long text stay in its row, and moving them there changes no answer', async () => {
  const s = await desk()
  const { query } = s.platform.db
  const ids = ['account_id', 'person_id', 'session_id', 'run_id']
  const outside = async () => (await query<{ texts: number }>(`select count(*)::int as texts from runs_search where ${ids.map(id => `pg_column_toast_chunk_id(${id}) is not null`).join(' or ')}`)).rows[0]!.texts
  const fillTable = () => query(`insert into runs_search (account_id, person_id, session_id, run_id, kind, at, size, words)
    select $1, $1, 'ses-' || upper(left(md5('chat' || n % 90), 26)), 'run_' || upper(left(md5('run' || n), 26)), case n % 7 when 0 then 'title' when 1 then 'message' else 'answer' end, now() + (n * 37 % 300) * interval '1 minute', 10 + n % 400,
      array_to_tsvector(array(select distinct word from (select '=' || $1 || '=' || $1 as word union all select 'w' || floor(80 * power((n * 7919 + k * 104729) % 1009 / 1009.0, 3)) from generate_series(1, 12) k union all select n || repeat('x', 2000)) all_words))
    from generate_series(1, 300) n`, [s.me])
  const next = ((seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647)(7)
  const questions = Array.from({ length: 300 }, () => Array.from({ length: 1 + Math.floor(next() * 6) }, () => `w${Math.floor(80 * next() ** 2)}`).join(' '))
  const answers = () => Promise.all(questions.map(question => s.find(question)))
  await query(`alter table runs_search ${ids.map(id => `alter column ${id} set storage extended`).join(', ')}`)
  await fillTable()
  await query('analyze runs_search')
  assert.ok((await outside()) >= 300)
  const before = await answers()
  assert.ok(before.filter(found => found.length === 10).length > 150)
  await query(await readFile(new URL('migrations/053_search_ids_in_row.sql', import.meta.url), 'utf8'))
  assert.equal(await outside(), 0)
  assert.deepEqual(await answers(), before)
  await query('delete from runs_search')
  await fillTable()
  assert.equal(await outside(), 0)
})

test('checks, tests, comparisons, deliveries and turns are not in the search', async () => {
  const s = await desk()
  const search = createSearch(s.platform, s.records)
  search.openFor('all')
  for (const [id, work, turn] of [['checks', '{"action":"checks"}', null], ['test', '{"action":"test"}', null], ['compare', '{"action":"compare","quiet":true}', null], ['deliver', '{"action":"deliver"}', null], ['turn', null, 'turn_1']] as const) {
    await s.change('put', `ses-${id}`, { title: 'Prices', issue: null })
    await s.platform.db.query(
      `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, work, turn, mode, started_by) values ($1, $2, $3, 'claude', $7, '', '[]', 'f', 'done', now(), $4, $5, $6, $2)`,
      [`run_${id}`, s.me, `ses-${id}`, work, turn, turn && 'chat', turn ? '' : 'Prices'])
    await s.platform.db.tx(tx => search.put(tx, { id: `run_${id}` as RunId, account_id: s.me, session_id: `ses-${id}` }))
    assert.deepEqual(await s.rows(), [], id)
  }
  await s.fill()
  assert.deepEqual(await s.rows(), [])
  assert.deepEqual((await s.platform.db.query('select id from runs_runs where not searched and turn is null')).rows, [])
})

test('a chat that is deleted while its texts are being filled in stays out of the search', async () => {
  const s = await desk(new Set())
  await s.ask('ses-1', 'Prices')
  await s.end({ type: 'done', text: 'Forty.' })
  s.runs.search.openFor('all')
  let filling: Promise<unknown> = Promise.resolve()
  await s.platform.db.tx(async tx => {
    await s.records.mutate<string>(s.me, 'browser', [{ mutationId: 'gone', collection: 'agentSessions', id: 'ses-1', op: 'delete' }], { tx })
    const filled = Promise.withResolvers<'filled'>()
    filling = s.fill().then(() => filled.resolve('filled'))
    const waits = async () => (await s.platform.db.query(`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)).rows.length > 0
    while (!(await waits()) && (await Promise.race([filled.promise, setTimeout(10)])) !== 'filled');
  })
  await filling
  await s.fill()
  assert.deepEqual(await s.rows(), [])
})

test('long texts are filled in over several steps', async () => {
  const s = await desk(new Set())
  for (let n = 1; n <= 5; n++) {
    await s.ask('ses-1', `Part ${n}`)
    await s.end({ type: 'done', text: `number${n} ${'lorem '.repeat(15_000)}` })
  }
  s.runs.search.openFor('all')
  const filled = async () => (await s.rows()).filter(row => row.kind === 'answer').length
  await s.fill()
  assert.equal(await filled(), 2)
  await s.fill()
  await s.fill()
  assert.equal(await filled(), 5)
})

test('a message inside a turn is found under its turn, and long ones are filled in over several steps', async () => {
  const s = await desk(new Set())
  for (let n = 1; n <= 4; n++) {
    await s.ask('ses-1', `Part ${n}`)
    const { id } = await s.end({ type: 'done', text: 'Ready.' })
    await writeInside(s.platform.db, id, `inside${n} ${'lorem '.repeat(15_000)}`)
    await writeInside(s.platform.db, id, `unread${n}`, { state: 'unclear' })
  }
  s.runs.search.openFor('all')
  await s.fill()
  assert.deepEqual([(await s.rows()).filter(row => row.kind === 'message').length, await s.chats('inside1')], [2, []])
  await s.fill()
  assert.deepEqual([await s.find('inside1'), await s.chats('unread1')], [[{ sessionId: 'ses-1', runId: (await s.rows()).find(row => row.run_id)?.run_id, kind: 'message' }], []])
})

test('chats that always fail are tried again after growing pauses and do not stop the others', async () => {
  const s = await desk(new Set())
  await s.ask('ses-good', 'Prices')
  for (let n = 0; n < 20; n++) await s.ask(`ses-bad-${n}`, 'Prices')
  let tries = 0
  const search = createSearch(s.platform, { mutate: s.records.mutate, list: async (account, collection, options) => {
    if (!options?.ids?.some(id => id.startsWith('ses-bad'))) return s.records.list(account, collection, options)
    tries += 1
    throw new Error('It cannot be read.')
  } })
  search.openFor('all')
  await search.fill()
  await search.fill()
  assert.deepEqual([tries, (await s.rows()).map(row => row.session_id)], [20, ['ses-good', 'ses-good']])
  for (const [seconds, expected] of [[59, 20], [1, 40], [60, 40], [60, 60], [239, 60], [1, 80]] as const) {
    s.platform.clock.advance(seconds * 1000)
    await search.fill()
    assert.equal(tries, expected)
  }
})

test('the words of a chat that was deleted without the search are removed once after a start', async () => {
  const s = await desk()
  await s.ask('ses-1', 'Prices')
  await s.platform.db.query("insert into runs_search select account_id, person_id, 'ses-gone', run_id, kind, at, size, words from runs_search")
  const search = createSearch(s.platform, s.records)
  search.openFor('all')
  await search.fill()
  assert.deepEqual((await s.rows()).map(row => row.session_id), ['ses-1', 'ses-1'])
})

test('a chat that got a new title without the search is found by the new one after a start, and other words stay as they are', async () => {
  const s = await desk()
  for (const [id, title, more] of [['ses-1', 'Lunch', {}], ['ses-2', 'Dinner', {}], ['ses-3', 'Tea', { quoted: [[0, 1]] }]] as const) {
    await s.ask(id, id === 'ses-3' ? 'Mail' : 'Prices', { title, ...(more as Partial<StartInput>) })
    await s.end({ type: 'done', text: 'Done.' })
  }
  const stored = () => s.platform.db.query<{ session_id: string; words: string; clean_title: boolean }>("select session_id, words::text as words, clean_title from runs_search where kind = 'title' order by session_id").then(({ rows }) => rows)
  const [old] = await stored()
  await s.change('patch', 'ses-1', { title: 'Zebra' })
  await s.change('patch', 'ses-3', { title: 'Coffee' })
  const expected = await stored()
  assert.deepEqual(expected.map(row => row.clean_title), [true, true, false], 'a chat with text from someone else has no title of its own')
  await s.platform.db.query("update runs_search set words = $1::tsvector, clean_title = not clean_title where session_id in ('ses-1', 'ses-3') and kind = 'title'", [old!.words])
  assert.deepEqual([await s.chats('zebra'), await s.chats('lunch')], [[], ['ses-3', 'ses-1']])
  const search = createSearch(s.platform, s.records)
  search.openFor('all')
  await search.fill()
  assert.deepEqual([await s.chats('zebra'), await s.chats('lunch'), await s.chats('dinner'), await s.chats('prices')], [['ses-1'], [], ['ses-2'], ['ses-2', 'ses-1']])
  assert.deepEqual(await stored(), expected)
})

test('the table is measured once after a start, when nothing is left to fill in', async () => {
  const s = await desk()
  const measured = async () => (await s.platform.db.query<{ texts: number }>("select reltuples::int as texts from pg_class where oid = 'runs_search'::regclass")).rows[0]?.texts
  for (let chat = 1; chat <= 21; chat++) await s.ask(`ses-${chat}`, 'Prices')
  await s.platform.db.query('delete from runs_search')
  assert.equal(await measured(), -1)
  await s.fill()
  assert.equal(await measured(), -1)
  await s.fill()
  assert.equal(await measured(), 42)
  await s.ask('ses-22', 'Prices')
  await s.fill()
  assert.equal(await measured(), 42)
})

test('while the search is off nothing is written, and turning it on fills in what is missing, newest first and in parts', async () => {
  const s = await desk(new Set())
  for (let n = 1; n <= 23; n++) {
    await s.ask(`ses-${n}`, `Prices number${n}`, { title: `Chat ${n}` })
    if (n < 23) await s.end({ type: 'done', text: `Answer${n}` })
  }
  await s.fill()
  assert.deepEqual([await s.rows(), await s.chats('prices')], [[], []])
  assert.deepEqual((await s.platform.db.query('select id from runs_runs where searched')).rows, [])

  s.runs.search.openFor(new Set([newAccount()]))
  await s.fill()
  assert.deepEqual(await s.rows(), [], 'another workspace is open, this one is not')

  s.runs.search.openFor(new Set([s.me]))
  await s.fill()
  assert.equal(new Set((await s.rows()).map(row => row.session_id)).size, 20)
  assert.deepEqual([await s.chats('number23'), await s.chats('answer22'), await s.chats('number1')], [['ses-23'], ['ses-22'], []])
  await s.fill()
  assert.deepEqual([await s.chats('answer1'), (await s.chats('chat 1'))[0]], [['ses-1'], 'ses-1'])
  const all = await s.rows()
  await s.fill()
  assert.deepEqual(await s.rows(), all)

  s.runs.search.openFor(new Set())
  await s.end({ type: 'done', text: 'Answer23' })
  await s.change('patch', 'ses-1', { title: 'Renamed' })
  assert.deepEqual([await s.chats('answer23'), await s.chats('renamed')], [['ses-23'], ['ses-1']])
  const closed = createSearch(s.platform, s.records)
  assert.deepEqual(await closed.look({ workspace: s.me, person: s.me }, 'answer23', null, 10), [])
})

test('a completed result becomes readable when its workspace opens and the search fills', async () => {
  const s = await desk(new Set())
  const { id } = await s.ask('ses-1', 'What should we bring?')
  await s.end({ type: 'done', text: 'Bring a blanket.' })
  const answer = async () => (await s.platform.db.tx(tx => s.runs.search.glance(tx, { workspace: s.me, person: s.me }, [{ sessionId: 'ses-1', runId: id }])))[0]?.hit?.answer
  assert.equal(await answer(), undefined)
  s.runs.search.openFor('all')
  s.runs.search.openFor(new Set([newAccount()]))
  await s.fill()
  assert.equal(await answer(), 'Bring a blanket.')
})

test('a run that is tried again adds its message only once', async () => {
  const s = await bench()
  s.runs.search.openFor('all')
  const me = s.person.accountId
  const laptop = await s.computer('Laptop')
  const first = await s.start({ sessionId: 'ses-1', message: 'Prices of March' })
  const [spec] = await s.claim(laptop)
  assert.ok(spec)
  await s.finish(laptop, first.id, spec.leaseToken, { type: 'failed', error: 'It broke.' })
  s.platform.clock.advance(1000)
  await s.runs.rerun(me, first.id, { requestId: 'again', startedBy: me })
  assert.deepEqual((await s.runs.search.look({ workspace: me, person: me }, 'prices', null, 10)).map(hit => hit.runId), [first.id])
})

test('the longest message with every word different is stored and found', async () => {
  const s = await desk()
  const words = Array.from({ length: 33_000 }, (_, i) => String.fromCodePoint(0x4e00 + Math.floor(i / 200), 0x4e00 + (i % 200)))
  await s.ask('ses-1', words.join(' '))
  assert.deepEqual([await s.chats(words[0]!), await s.chats(words.at(-1)!)], [['ses-1'], ['ses-1']])
})

test('erasing a workspace or a person takes their rows out of the search', async t => {
  const s = await desk()
  const other = await s.colleague()
  await s.ask('ses-mine', 'Prices')
  await s.ask('ses-other', 'Prices', { startedBy: other })
  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now(), every: () => {} })
  t.after(() => own.close())
  const handles = startModules(MODULES, own)
  const erase = (account: AccountId) => eraseAccount({ db: own.db, log: own.log, files: s.platform.files }, handles, account, { settleMs: 0, stopMs: 0 })
  assert.equal((await countAccount(own, handles, other)).rows['runs_search'], 2)
  await erase(other)
  assert.deepEqual([...new Set((await s.rows()).map(row => row.session_id))], ['ses-mine'])
  await erase(s.me)
  assert.deepEqual(await s.rows(), [])
})
