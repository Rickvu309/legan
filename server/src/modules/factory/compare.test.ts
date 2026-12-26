import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import { applyChange } from './changes.ts'
import { diffItems, fewestChanges } from './diff.ts'
import { changesBetween, type SpecText } from './suggestions.ts'
import { setupAgent } from './testing/agent.ts'

const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const kept = (old: string) => old || 'fresh'
const text = (body: Block[]): SpecText => ({ title: 'Nhắc việc', body, criteria: [] })
const words = (body: readonly Block[]) => body.map(block => ('text' in block ? block.text : ''))

const BEFORE: Block[] = [
  p('intro', 'Khách hàng quên hạn nộp hồ sơ mỗi tháng.'),
  { id: 'head', type: 'h', text: 'How it works' },
  p('mail', 'A reminder goes out by email three days before the deadline.'),
  { id: 'plan', type: 'table', rows: [['Day', 'Message'], ['Monday', 'First reminder']] },
  p('empty', ''),
  p('end', 'Nothing else changes for the client.'),
]

test('a rewritten paragraph is matched with the one it shares most words with, of the same kind, and the rest is added or removed', () => {
  const after: Block[] = [
    p('n1', 'KHÁCH HÀNG quên hạn nộp hồ sơ, và gọi điện mỗi tháng.'),
    p('n2', 'A reminder goes out by text message three days before the deadline.'),
    { id: 'n3', type: 'table', rows: [['Day', 'Message'], ['Monday', 'Second reminder']] },
    p('n4', 'Something new that was never said.'),
    p('end', 'Nothing else changes for the client.'),
  ]
  assert.deepEqual(diffItems(BEFORE, after, kept).map(({ before, after: next, follows }) => [before?.id ?? null, next?.id ?? null, follows]), [
    ['head', null, null], ['empty', null, null], ['intro', 'intro', null], ['mail', 'mail', null], ['plan', 'plan', null], [null, 'n4', 'plan'],
  ])
})

test('a text that was pasted anew takes every change, and one that was pasted twice takes none', () => {
  const written = BEFORE.map(block => ('text' in block && block.text ? { ...block, text: `${block.text} Every time.` } : block)) as Block[]
  const changes = changesBetween(text(BEFORE), { title: 'Nhắc việc', body: written, criteria: null }, [])
  assert.equal(changes.length, 4)
  const pasted = BEFORE.map((block, i) => ({ ...block, id: `pasted-${i}` }))
  const applied = changes.reduce((now, change) => applyChange(now, change, changes).value, text(pasted))
  assert.deepEqual([words(applied.body), applied.body.map(block => block.id)], [words(written), pasted.map(block => block.id)])
  const twice = text([...pasted, ...pasted.map(block => ({ ...block, id: `${block.id}-again` }))])
  assert.deepEqual(changes.map(change => applyChange(twice, change, changes).fit), ['stale', 'stale', 'stale', 'stale'])
})

test('added paragraphs find their place through the ones they follow, whichever is accepted first', () => {
  const added = ['One.', 'Two.', 'Three.'].map((line, i) => p(`new-${i}`, line))
  const changes = changesBetween(text(BEFORE), { title: 'Nhắc việc', body: [...BEFORE.slice(0, 2), ...added, ...BEFORE.slice(2)], criteria: null }, [])
  const last = applyChange(text(BEFORE), changes[2]!, changes)
  assert.deepEqual([last.fit, words(last.value.body).slice(1, 4)], ['fits', ['How it works', 'Three.', 'A reminder goes out by email three days before the deadline.']])
  const without = text(BEFORE.filter(block => block.id !== 'head'))
  assert.deepEqual(changes.map(change => applyChange(without, change, changes).fit), ['stale', 'stale', 'stale'])
})

test('a suggestion of 400 changes is taken and one of 401 is refused, whether paragraphs are rewritten or added', async () => {
  const manyLines = (count: number, of: string) => Array.from({ length: count }, (_, i) => p(`line-${i}`, `${of} ${i}`))
  const agent = await setupAgent()
  await agent.type({ body: manyLines(401, 'Line') })
  const spec = await agent.start()
  const say = async (body: Block[]) => (await agent.suggest(spec, { text: words(body).join('\n\n') })).text
  const refused = 'This changes more than 400 paragraphs. Suggest less at once.'
  assert.match(await say(manyLines(401, 'Row')), new RegExp(refused))
  assert.match(await say([...manyLines(401, 'Line'), ...manyLines(401, 'More')]), new RegExp(refused))
  assert.match(await say([...manyLines(400, 'Row'), p('last', 'Line 400')]), /^Suggested 400 changes\./)
})

test('the count before the comparison is never more than the changes it finds', () => {
  const [one, two] = [BEFORE, BEFORE.map((block, i) => ({ ...block, id: `new-${i}` }))]
  const texts = [one, two, one.slice(2), one.toReversed(), [...two, p('more', 'More.')], [], [p('intro', 'Other words.'), ...one.slice(1)]]
  for (const before of texts) for (const after of texts) assert.ok(fewestChanges(before, after) <= diffItems(before, after, kept).length)
  assert.deepEqual([fewestChanges(one, two), fewestChanges(one, []), fewestChanges([], one)], [0, 6, 6])
})

const lines = (more: string) => ['One', 'Two', 'Three'].map((line, i) => p(`line-${i}`, `${line} ${more}`))

test('a suggestion that is named many times is answered each time and read once', async () => {
  const agent = await setupAgent()
  await agent.type({ body: lines('is sent.') })
  const spec = await agent.start()
  await agent.suggest(spec, { text: words(lines('is sent once.')).join('\n\n') })
  const [one] = await agent.suggestions()
  assert.ok(one)
  const decide = async (times: number) => {
    let answers: { change: string | null; outcome: string }[] = []
    const calls = await agent.countQueries(async () => {
      const { status, body } = await agent.decide('accept', Array.from({ length: times }, () => ({ suggestion: one.id, changes: one.changes.map(change => change.id) })))
      assert.equal(status, 200)
      answers = body.results.map(({ change, outcome }) => ({ change, outcome }))
    })
    return { calls, answers }
  }
  const same = async (outcome: string) => {
    const [once, often] = [await decide(1), await decide(30)]
    assert.ok(once.answers.length && once.answers.every(answer => answer.outcome === outcome), outcome)
    assert.equal(often.calls, once.calls)
    assert.deepEqual(often.answers, Array.from({ length: 30 }, () => once.answers).flat())
  }
  await agent.type({ body: lines('has changed since.') })
  await same('stale')
  await agent.type({ body: lines('is sent.') })
  assert.ok((await decide(1)).answers.every(({ outcome }) => outcome === 'accepted'))
  await same('accepted')
})

test('a comparison ends whatever ids the paragraphs have', () => {
  const texts = [
    [p('x', 'One.'), p('x', 'Two.')], [p('x', 'One.')], [p('x', 'One.'), p('a', 'Between.'), p('x', 'Two.')],
    [p('x', 'One.'), p('a', 'Between.')], [p('x', 'One.'), p('x', 'One.'), p('x', 'One.')], [],
  ]
  for (const before of texts) for (const after of texts) {
    const changes = diffItems(before, after, old => old || 'fresh')
    assert.ok(changes.length <= before.length + after.length)
    if (before === after) assert.deepEqual(changes, [])
  }
})

for (const [decision, outcome] of [['accept', 'accepted'], ['reject', 'rejected']] as const) test(`a suggestion that one request names twice is ${outcome} once`, async () => {
  const agent = await setupAgent()
  await agent.type({ body: lines('is sent.') })
  await agent.suggest(await agent.start(), { text: words(lines('is sent once.')).join('\n\n') })
  const [one] = await agent.suggestions()
  assert.equal(one?.changes.length, 3)
  const { status, body } = await agent.decide(decision, [{ suggestion: one.id }, { suggestion: one.id }], 'twice')
  assert.equal(status, 200)
  assert.deepEqual(body.results.map(answer => [answer.change, answer.outcome]), one.changes.map(change => [change.id, outcome]))
  const { rows } = await agent.platform.db.query<{ settled: unknown }>(`select undo->'settled' as settled from factory_decisions where id = 'twice'`)
  assert.deepEqual(rows, [{ settled: [{ id: one.id, changes: one.changes.map(change => change.id) }] }])
})
