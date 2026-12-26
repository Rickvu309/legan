import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { signIn } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const FAILS = [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }]

async function withDocuments(t: TestContext, count = 1) {
  const c = await talking(t)
  let writes = 0
  const write = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data: Record<string, unknown> = {}, accountId = c.accountId) => {
    const [result] = await c.records.mutate<string>(accountId, 'browser', [{ mutationId: `w-${++writes}`, collection, id, op, ...(op !== 'delete' && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  const rules = (n: number) => ({ title: `Rules ${n}`, issue: null, owner: null, body: [{ type: 'p', text: `Rule ${n} says to open at eight.` }] })
  for (let n = 1; n <= count; n++) await write('documents', `doc-rules${n}`, 'put', rules(n))
  const propose = async (open: readonly string[], text: string) => {
    await c.write('Look at my rules. Say what you would cut and ask me')
    const turn = await c.turn()
    assert.match(await turn.use('find_work', { words: 'Rules' }), /doc-rules1/)
    for (const id of open) assert.match(await turn.use('read_work', { id }), /open at eight/)
    await turn.done(`${text}\nLEGAN_ASKS: Is that fine?`)
    await c.settle()
    c.platform.clock.advance(1000)
  }
  const agree = async (item?: string) => {
    await c.write('Yes, do exactly that')
    const turn = await c.turn()
    assert.match(await turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: turn.ids }), /goes with it/)
    await turn.done()
    await c.settle()
  }
  const started = async () => {
    const [run] = await c.work()
    assert.ok(run)
    const view = await c.s.runs.get(c.accountId, run.id)
    return { run, sources: view?.sources.toSorted(), has: [...run.prompt.matchAll(/Rule (\d) says/g)].map(found => Number(found[1])).toSorted() }
  }
  return { ...c, put: write, rules, propose, agree, started }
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

test('a document that is deleted, closed to Legan or of another account is not given', async t => {
  const c = await withDocuments(t, 3)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await c.put('documents', 'doc-theirs', 'put', c.rules(9), other.accountId)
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

test('a document that someone else’s text came into since closes the work off', async t => {
  const c = await withDocuments(t)
  await c.propose(['doc-rules1'], 'I would cut the first rule.')
  await c.put('documents', 'doc-rules1', 'patch', { outside: true })
  await c.write('Yes, do exactly that')
  const turn = await c.turn()
  await turn.use('start_work', { messages: turn.ids })
  await turn.done()
  await c.settle()
  const { run, has } = await c.started()
  assert.deepEqual([has, run.mode, run.web], [[1], 'outside', false])
})
