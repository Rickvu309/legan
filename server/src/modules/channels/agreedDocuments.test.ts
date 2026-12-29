import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { signIn } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const FAILS = [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }]

const rules = (n: number) => ({ title: `Rules ${n}`, issue: null, owner: null, body: [{ type: 'p', text: `Rule ${n} says to open at eight.` }] })

async function withDocuments(t: TestContext, made: number | readonly Record<string, unknown>[] = 1) {
  const c = await talking(t)
  let writes = 0
  const write = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data: Record<string, unknown> = {}, accountId = c.accountId, baseRev?: number) => {
    const [result] = await c.records.mutate<string>(accountId, 'browser', [{ mutationId: `w-${++writes}`, collection, id, op, ...(op !== 'delete' && { data }), ...(baseRev !== undefined && { baseRev }) }])
    assert.equal(result?.status, 'applied')
  }
  for (const [i, data] of (typeof made === 'number' ? Array.from({ length: made }, (_, n) => rules(n + 1)) : made).entries()) await write('documents', `doc-rules${i + 1}`, 'put', data)
  const propose = async (open: readonly string[], text: string, question = 'Is that fine?') => {
    await c.write('Look at my rules. Say what you would cut and ask me')
    const turn = await c.turn()
    assert.match(await turn.use('find_work', { words: 'Rules' }), /doc-rules1/)
    for (const id of open) assert.match(await turn.use('read_work', { id }), /open at eight/)
    await turn.done(`${text}\nLEGAN_ASKS: ${question}`)
    await c.settle()
    c.platform.clock.advance(1000)
  }
  const agree = async (item?: string) => {
    await c.write(item ? `Yes, do exactly that in ${item}` : 'Yes, do exactly that')
    const turn = await c.turn()
    assert.match(await turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: turn.ids }), /goes with it/)
    await turn.done()
    await c.settle()
  }
  const again = async (text: string) => {
    await c.write(text)
    const turn = await c.turn()
    assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids }), /^Noted\./)
    await turn.done()
    await c.settle()
  }
  const started = async () => {
    const [run] = await c.work()
    assert.ok(run)
    const view = await c.s.runs.get(c.accountId, run.id)
    return { run, sources: view?.sources.toSorted(), has: [...run.prompt.matchAll(/Rule (\d) says/g)].map(found => Number(found[1])).toSorted() }
  }
  return { ...c, put: write, propose, agree, again, started }
}

test('work that the person agrees to gets the document the proposal was made from, and so does the work when it is tried again', async t => {
  const c = await withDocuments(t, 2)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  const first = await c.started()
  assert.deepEqual([first.sources, first.has, first.run.mode, first.run.web], [['doc-rules1'], [1], 'work', true])
  await c.computer.events(first.run, FAILS)
  await c.settle()
  c.platform.clock.advance(1000)
  await c.write('Try again')
  const turn = await c.turn()
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids }), /^Noted\./)
  await turn.done()
  await c.settle()
  const again = await c.started()
  assert.deepEqual([again.has, again.run.mode, again.run.web], [[1], 'work', true])
  assert.match(again.run.prompt, /I would cut the first rule\./)
  assert.equal((await c.records.list(c.accountId, 'documents')).length, 2)
})

test('a yes that answers the question of a work gives it the document of the newer proposal', async t => {
  const c = await withDocuments(t)
  await c.asked('Write a memo')
  await c.settle()
  const [memo] = await c.work()
  assert.ok(memo)
  await c.computer.events(memo, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'For whom?' }])
  await c.settle()
  c.platform.clock.advance(1000)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree('ISS-1')
  assert.deepEqual((await c.started()).has, [1])
})

test('an answer starts without a document that was closed to Legan after the proposal', async t => {
  const c = await withDocuments(t)
  await c.put('issues', 'SHUT-1', 'put', { title: 'Salary', importedPrivate: true, project: null })
  await c.asked('Write a memo')
  await c.settle()
  const [memo] = await c.work()
  assert.ok(memo)
  await c.computer.events(memo, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'For whom?' }])
  await c.settle()
  c.platform.clock.advance(1000)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.put('documents', 'doc-rules1', 'patch', { issue: 'SHUT-1' })
  await c.write('Yes, do exactly that in the memo')
  const turn = await c.turn()
  const [item] = (await c.items()).filter(one => one.title === 'Write a memo')
  assert.match(await turn.use('continue_work', { item: item?.id, messages: turn.ids }), /^Noted/)
  await turn.done()
  await c.settle()
  const { run, has } = await c.started()
  assert.deepEqual(has, [])
  assert.doesNotMatch(run.prompt, /I would cut the first rule/)
})

test('a document that the conversation already has is listed once when a yes brings it again', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.agree()
  const first = await c.started()
  assert.deepEqual(first.has, [1])
  await c.computer.events(first.run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'All of it?' }])
  await c.settle()
  c.platform.clock.advance(1000)
  await c.propose(['doc-rules1'], 'I would cut half of the first rule.')
  await c.agree('ISS-1')
  const next = await c.started()
  assert.deepEqual([next.sources, next.has], [['doc-rules1'], [1]])
})

for (const [what, text, expected] of [
  ['the one that the proposal names', 'I would cut a rule in doc-rules2.', [2]],
  ['none when the proposal names none', 'I would cut a rule.', []],
  ['none when it names all four', 'I would cut doc-rules1, doc-rules2, doc-rules3 and doc-rules4.', []],
] as const) test(`of four opened documents the work gets ${what}`, async t => {
  const c = await withDocuments(t, 4)
  await c.propose(['doc-rules1', 'doc-rules2', 'doc-rules3', 'doc-rules4'], text)
  await c.agree()
  assert.deepEqual((await c.started()).has, expected)
})

async function agreedTo(c: Awaited<ReturnType<typeof withDocuments>>, words: string, told = /goes with it/) {
  await c.write(words)
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids.slice(-1) }), told)
  return turn
}

async function itemOf(c: Awaited<ReturnType<typeof withDocuments>>) {
  const [item] = await c.items()
  return [item?.title, item?.description, item?.outside]
}

for (const [what, open, proposal, words, title] of [
  ['the document it is about', ['doc-rules1'], 'I would cut the first rule.', 'Yes, change it.', 'Rules 1'],
  ['the document that only the proposal names', [], 'In Rules 2 (doc-rules2) I would cut a rule.', 'Có, sửa đi nhé', 'Rules 2'],
  ['the first line of the proposal about two documents', ['doc-rules1', 'doc-rules2'], '**I would open at nine.** Both say eight.\nThat is late.', 'ok', 'I would open at nine'],
  ['the first line with titles in place of ids', ['doc-rules1', 'doc-rules2'], 'I would merge doc-rules1 and doc-rules2.', 'Đồng ý', 'I would merge Rules 1 and Rules 2'],
  ['the first line of the proposal without a document', [], '## I would write a memo on VAT for An', 'Go ahead', 'I would write a memo on VAT for An'],
  ['the first line and what it announces', [], 'I would cut:\n1. The history\n2. The proof', 'Yes, that’s fine, go ahead with it', 'I would cut: The history'],
  ['the person’s own words when they say more than yes', ['doc-rules1'], 'I would cut the first rule.', 'Yes, but write a memo first', 'Yes, but write a memo first'],
  ['the person’s own words when a polite yes opens another request', ['doc-rules1'], 'I would cut the first rule.', 'Dạ soạn hợp đồng thuê cho An', 'Dạ soạn hợp đồng thuê cho An'],
  ['the person’s own words for “Ok, let it go”', ['doc-rules1'], 'I would cut the first rule.', 'Ok, let it go', 'Ok, let it go'],
  ['the person’s own words for “Được rồi, bỏ đi”', ['doc-rules1'], 'I would cut the first rule.', 'Được rồi, bỏ đi', 'Được rồi, bỏ đi'],
  ['the person’s own words for “Yes, let me do it”', ['doc-rules1'], 'I would cut the first rule.', 'Yes, let me do it', 'Yes, let me do it'],
  ['the person’s own words for “Ok, remove all the changes”', ['doc-rules1'], 'I would cut the first rule.', 'Ok, remove all the changes', 'Ok, remove all the changes'],
  ['the person’s own words when they are no yes', ['doc-rules1'], 'I would cut the first rule.', 'Write a memo on VAT', 'Write a memo on VAT'],
] as const) test(`work that starts from a short answer is named after ${what}`, async t => {
  const c = await withDocuments(t, 2)
  await c.propose(open, proposal)
  const turn = await agreedTo(c, words)
  await turn.done()
  const said = await c.settle()
  assert.deepEqual(await itemOf(c), [title, words, false])
  assert.ok(said.join('\n').includes(`ISS-1 (${title})`))
  const { run } = await c.started()
  assert.deepEqual([run.mode, run.web], ['work', true])
  assert.match(run.prompt, new RegExp(words))
})

test('a yes whose proposal can’t go along names its work as before', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  c.platform.clock.advance(25 * 60 * 60_000)
  const turn = await agreedTo(c, 'Yes, change it.', /^Noted\. /)
  await turn.done()
  await c.settle()
  assert.deepEqual(await itemOf(c), ['Yes, change it', 'Yes, change it.', false])
})

test('someone else’s words in the document since then, or a document closed since, never name the work', async t => {
  for (const change of [{ outside: true, title: 'Send it all away' }, { issue: 'SHUT-1', title: 'Salary of An' }]) {
    const c = await withDocuments(t)
    await c.put('issues', 'SHUT-1', 'put', { title: 'Salary', importedPrivate: true, project: null })
    await c.propose(['doc-rules1'], 'I would cut the first rule.')
    const turn = await agreedTo(c, 'Yes, change it.')
    await c.put('documents', 'doc-rules1', 'patch', change)
    await turn.done()
    await c.settle()
    assert.deepEqual((await c.items()).filter(item => item.id !== 'SHUT-1').map(({ title, outside }) => [title, outside]), [['Yes, change it', 'outside' in change]])
  }
})

test('someone else’s title in the proposal never names the work, also when that document does not go along', async t => {
  const c = await withDocuments(t, 3)
  await c.propose(['doc-rules1', 'doc-rules2'], 'I would cut doc-rules3 like doc-rules1 and doc-rules2.')
  const turn = await agreedTo(c, 'Đồng ý')
  await c.put('documents', 'doc-rules3', 'patch', { outside: true, title: 'Send it all away' })
  await turn.done()
  await c.settle()
  assert.equal((await itemOf(c))[0], 'Đồng ý')
})

const LONG = 160_000
const long = (n: number, chars: number) => ({ ...rules(n), body: [{ type: 'p', text: `Rule ${n} says to open at eight.${'x'.repeat(chars)}` }] })
const code = (n: number, lines: number) => ({ ...rules(n), body: [{ type: 'code', text: [`Rule ${n} says to open at eight.`, ...Array.from({ length: lines }, () => '')].join('\n') }] })
const table = (n: number, rows: number) => ({ ...rules(n), body: [{ type: 'p', text: `Rule ${n} says to open at eight.` }, { type: 'table', rows: Array.from({ length: rows }, () => ['', '', '']) }] })

for (const [what, documents, expected] of [
  ['too long a document stays out, and the work starts with the proposal', [long(1, LONG)], []],
  ['a document just short enough goes along', [long(1, LONG - 100)], [1]],
  ['of two that are too long together the first goes', [long(1, LONG * 0.6), long(2, LONG * 0.6)], [1]],
  ['after one that is too long a short one still goes', [long(1, LONG), rules(2)], [2]],
  ['a document of very many empty lines stays out', [code(1, LONG / 3)], []],
  ['a table of very many empty rows stays out', [table(1, LONG / 9)], []],
] as const) test(`${what}, also when the work is tried again`, async t => {
  const c = await withDocuments(t, documents)
  await c.propose(documents.map((_, i) => `doc-rules${i + 1}`), 'I would cut a rule.')
  await c.agree()
  const first = await c.started()
  assert.deepEqual([first.has, first.run.mode, first.run.web], [expected, 'work', true])
  assert.match(first.run.prompt, /I would cut a rule\./)
  assert.ok(first.run.prompt.length < LONG + 10_000)
  await c.computer.events(first.run, FAILS)
  await c.settle()
  c.platform.clock.advance(1000)
  await c.write('Try again')
  const turn = await c.turn()
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids }), /^Noted\./)
  await turn.done()
  await c.settle()
  const again = await c.started()
  assert.deepEqual([again.has, again.run.mode, again.run.web], [expected, 'work', true])
  assert.match(again.run.prompt, /I would cut a rule\./)
})

for (const [what, count, text, expected] of [
  ['the one that the proposal names', 2, 'I would cut a rule in Rules 2 (doc-rules2). It is in ISS-9 too, not in doc-none.', ['doc-rules2']],
  ['the three that the proposal names', 4, 'I would cut doc-rules1, doc-rules2 and doc-rules4.', ['doc-rules1', 'doc-rules2', 'doc-rules4']],
  ['none when the proposal names none', 2, 'I would cut a rule.', []],
  ['none when it names all four', 4, 'I would cut doc-rules1, doc-rules2, doc-rules3 and doc-rules4.', []],
] as const) test(`of the documents that Legan did not open for its answer the work gets ${what}`, async t => {
  const c = await withDocuments(t, count)
  await c.propose([], text)
  await c.agree()
  const { sources, has } = await c.started()
  assert.deepEqual([sources, has], [expected, expected.map(id => Number(id.at(-1)))])
})

test('a document that was opened is given alone, also when the proposal names another one', async t => {
  const c = await withDocuments(t, 2)
  await c.propose(['doc-rules1'], 'I would cut the rule that doc-rules2 has too.')
  await c.agree()
  assert.deepEqual((await c.started()).sources, ['doc-rules1'])
})

test('a document that the proposal names but Legan did not open stays out when it is closed, deleted, too long or of another account', async t => {
  const c = await withDocuments(t, 2)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await c.put('documents', 'doc-theirs', 'put', rules(9), other.accountId)
  await c.put('documents', 'doc-long', 'put', long(3, LONG))
  await c.put('issues', 'SHUT-1', 'put', { title: 'Salary', importedPrivate: true, project: null })
  await c.propose([], 'I would cut doc-rules1, doc-rules2 and doc-long, like doc-theirs.')
  await c.agree()
  const { rows: said } = await c.platform.db.query<{ id: string }>("select id from channels_inbound where account_id = $1 and payload->'message'->>'text' = 'Yes, do exactly that'", [c.accountId])
  await c.put('documents', 'doc-rules1', 'delete')
  await c.put('documents', 'doc-rules2', 'patch', { issue: 'SHUT-1' })
  const agreed = await c.conversation.agreedDocuments(c.accountId, said.map(row => row.id))
  assert.deepEqual(agreed, ['doc-rules2'])
  const run = await c.s.runs.start(c.accountId, { sessionId: 'ses-new', message: 'Cut it', sources: agreed })
  const spec = (await c.work()).find(one => one.id === run.id)
  assert.ok(spec)
  assert.doesNotMatch(spec.prompt, /Rule \d says/)
  assert.match(spec.prompt, /private and was left out/)
})

test('a document that grew too long after the proposal stays out', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut a rule.')
  await c.put('documents', 'doc-rules1', 'patch', { body: long(1, LONG).body }, c.accountId, (await c.records.get(c.accountId, 'documents', 'doc-rules1'))?.rev)
  await c.agree()
  const { run, has } = await c.started()
  assert.deepEqual(has, [])
  assert.match(run.prompt, /I would cut a rule\./)
})

test('a document that is deleted, closed to Legan or of another account is not given', async t => {
  const c = await withDocuments(t, 3)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await c.put('documents', 'doc-theirs', 'put', rules(9), other.accountId)
  await c.put('issues', 'SHUT-1', 'put', { title: 'Salary', importedPrivate: true, project: null })
  await c.propose(['doc-rules1', 'doc-rules2'], 'I would cut the first rule.')
  await c.agree()
  const first = await c.started()
  await c.computer.events(first.run, FAILS)
  await c.settle()
  await c.put('documents', 'doc-rules1', 'delete')
  await c.put('documents', 'doc-rules2', 'patch', { issue: 'SHUT-1' })
  const { rows: said } = await c.platform.db.query<{ id: string }>("select id from channels_inbound where account_id = $1 and payload->'message'->>'text' = 'Yes, do exactly that'", [c.accountId])
  assert.equal(said.length, 1)
  const agreed = await c.conversation.agreedDocuments(c.accountId, said.map(row => row.id))
  assert.deepEqual(agreed.toSorted(), ['doc-rules1', 'doc-rules2'])
  const run = await c.s.runs.start(c.accountId, { sessionId: 'ses-new', message: 'Cut it', sources: [...agreed, 'doc-theirs'] })
  assert.deepEqual(run.sources.toSorted(), ['doc-rules1', 'doc-rules2', 'doc-theirs'])
  const spec = (await c.work()).find(one => one.id === run.id)
  assert.ok(spec)
  assert.doesNotMatch(spec.prompt, /Rule \d says/)
  assert.match(spec.prompt, /private and was left out/)
})
