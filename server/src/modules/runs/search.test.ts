import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startModules, type AccountId } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import type { StartInput } from './index.ts'
import { bench, SHARED } from './testing/router.ts'
import { MODULES, newAccount, setup } from './testing/setup.ts'

async function desk(open: 'all' | ReadonlySet<string> = 'all') {
  const jobs: Array<() => unknown> = []
  const s = await setup({ every: (_ms, job) => void jobs.push(job) })
  const me = newAccount()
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
    const person = newAccount()
    await s.pair(me, 'Their laptop', 'Ubuntu 24.04', person)
    return person
  }
  const find = (text: string, person: AccountId = me, workspace: AccountId = me) => s.runs.search.find({ workspace, person }, text)
  const chats = async (text: string) => (await find(text)).map(hit => hit.sessionId)
  const fill = () => Promise.all(jobs.map(job => job()))
  const rows = async () => (await s.platform.db.query<{ session_id: string; person_id: string; run_id: string; kind: string }>('select session_id, person_id, run_id, kind from runs_search order by session_id, run_id, kind')).rows
  return { ...s, me, token, change, ask, end, colleague, find, chats, fill, rows }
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
    assert.deepEqual((await s.find(text)).map(({ sessionId, title, runId, kind: where }) => [sessionId, title, runId, where]), [['ses-1', 'Đơn hàng Hà Nội', kind === 'title' ? null : run.id, kind]], text)
  }
  for (const text of ['hoa sen', '', '  ', `' | '`, `=${s.me}=${s.me}`, '\0']) assert.deepEqual(await s.find(text), [], text)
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

test('a question is found by its own words and by the text above it', async () => {
  const s = await desk()
  await s.ask('ses-1', 'Plan it')
  await s.end({ type: 'question', text: 'Which venue?' }, [{ type: 'text', text: 'The caterer costs 900.\nLEGAN_QUESTION: Which venue?' }])
  for (const text of ['venue', 'caterer 900']) assert.deepEqual(await s.chats(text), ['ses-1'], text)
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
  await s.runs.rerun(me, run.id, { requestId: 'again', pick: { source: SHARED, model: null, machine: laptop.machineId } })
  assert.equal((await s.report(laptop.token, run.id, spec!.leaseToken, [{ seq: 2, type: 'done', text: 'Seven invoices are missing.' }])).status, 200)
  assert.deepEqual((await s.runs.search.find({ workspace: me, person: me }, 'seven invoices')).map(hit => hit.runId), [run.id])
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

test('work that is not a chat is not in the search', async () => {
  const s = await desk()
  await s.platform.db.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, work, turn, mode, started_by)
     values ('run_checks', $1, 'wo-1', 'claude', 'Prices', '', '[]', 'f', 'done', now(), '{"action":"checks"}', null, null, $1), ('run_turn', $1, 'turn_1', 'claude', '', '', '[]', 'f', 'done', now(), null, 'turn_1', 'chat', $1)`, [s.me])
  await s.fill()
  assert.deepEqual(await s.rows(), [])
  assert.deepEqual((await s.platform.db.query('select id from runs_runs where not searched and turn is null')).rows, [])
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
  assert.equal((await s.rows()).length, all.length)
  s.runs.search.openFor('all')
  assert.deepEqual([await s.chats('answer23'), await s.chats('renamed')], [[], ['ses-1']])
  await s.fill()
  assert.deepEqual(await s.chats('answer23'), ['ses-23'])
})

test('a run that is tried again adds its message only once', async () => {
  const s = await desk()
  const first = await s.ask('ses-1', 'Prices of March')
  await s.end({ type: 'failed', error: 'It broke.' })
  s.platform.clock.advance(1000)
  await s.runs.rerun(s.me, first.id, { requestId: 'again' })
  assert.deepEqual((await s.find('prices')).map(hit => hit.runId), [first.id])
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
  assert.deepEqual((await countAccount(own, handles, other)).rows, { runs_search: 2 })
  await erase(other)
  assert.deepEqual([...new Set((await s.rows()).map(row => row.session_id))], ['ses-mine'])
  await erase(s.me)
  assert.deepEqual(await s.rows(), [])
})
