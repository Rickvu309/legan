import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPages, refusal, sentOf, type Answer, type Key, type Sent } from './answers.ts'
import { bench } from './testing/bench.ts'

const MOST = 40_000
const lengthOf = (sent: Sent) => JSON.stringify(sent).length
const textOf = (sent: Sent) => sent.content[0].text
const small = (text: string) => lengthOf(sentOf({ text, data: {} }).sent)

test('an answer of exactly 40,000 characters goes out whole, and one more is cut', () => {
  const room = MOST - small('')
  const whole = sentOf({ text: 'x'.repeat(room), data: {} })
  assert.deepEqual([whole.isWhole, lengthOf(whole.sent)], [true, MOST])
  const over = sentOf({ text: 'x'.repeat(room + 1), data: {} })
  assert.equal(over.isWhole, false)
  assert.ok(lengthOf(over.sent) <= MOST && lengthOf(over.sent) > MOST - 10)
  assert.match(textOf(over.sent), /was cut here\. Ask for less at a time\.$/)
})

test('text and structured content count together, as they are sent', () => {
  const half = 'x'.repeat(MOST / 2)
  const page = { total: 7, next: 'later' }
  const both = sentOf({ text: half, data: { body: half }, page })
  assert.equal(both.isWhole, false)
  assert.ok(lengthOf(both.sent) <= MOST)
  assert.deepEqual(both.sent.structuredContent, { body: half, ...page, cut: true })
  const large = sentOf({ text: 'Short', data: { body: 'x'.repeat(MOST) }, page })
  assert.deepEqual([large.isWhole, large.sent.structuredContent], [false, { ...page, cut: true }])
  assert.ok(textOf(large.sent).startsWith('Short'))
  const quoted = sentOf({ text: '"\n'.repeat(MOST / 3), data: {} })
  assert.equal(quoted.isWhole, false)
  assert.ok(lengthOf(quoted.sent) <= MOST && lengthOf(quoted.sent) > MOST - 10)
  assert.ok(lengthOf(refusal('"'.repeat(MOST))) <= MOST)
})

test('a cut never leaves half of a sign', () => {
  for (const sign of ['😀', '👩‍👩‍👧', '𝒳']) {
    for (let before = 0; before < sign.length; before++) {
      const text = textOf(sentOf({ text: 'x'.repeat(before) + sign.repeat(MOST), data: {} }).sent)
      const kept = text.slice(before, text.indexOf('\n\nThis answer'))
      assert.ok(text.isWellFormed())
      assert.equal(kept.length % sign.length, 0)
      assert.ok(kept.length > MOST - 1_000)
    }
  }
})

type Row = { id: string; words: string }
const rows = (n: number, words = 'word '.repeat(200)): Row[] => Array.from({ length: n }, (_, at) => ({ id: `row-${String(at).padStart(3, '0')}`, words }))
const byId = ({ id }: Row) => [id]
const show = ({ id, words }: Row) => ({ text: words, data: { id } })
const idsOf = (answer: Answer) => (answer.data['items'] as { id: string }[]).map(({ id }) => id)

test('the pages of a long list hold every row once, each with the total, and fit', async () => {
  const pages = createPages(undefined)
  const all = rows(130)
  const seen: string[] = []
  let cursor: string | null | undefined
  let count = 0
  while (cursor !== null) {
    const { answer, shown } = await pages('grant', 'find', cursor ? { words: 'a', cursor } : { words: 'a' })(all, byId, show)
    assert.equal(sentOf(answer).isWhole, true)
    assert.equal(answer.page?.total, all.length)
    assert.deepEqual(shown.map(({ id }) => id), idsOf(answer))
    seen.push(...idsOf(answer))
    cursor = answer.page?.next
    count++
  }
  assert.ok(count > 2)
  assert.deepEqual(seen, all.map(({ id }) => id))
})

test('the next page goes on after the last row, also when rows before it came or went', async () => {
  const pages = createPages('one secret')
  const all = rows(100)
  const page = (given: Row[], cursor?: string) => pages('grant', 'find', cursor ? { cursor } : {})(given, byId, show)
  const first = await page(all)
  const cursor = first.answer.page?.next
  assert.ok(cursor)
  const expected = all[first.shown.length]?.id
  for (const given of [all, all.slice(5), all.slice(first.shown.length), all.filter(row => row !== first.shown.at(-1)), [...rows(3).map(row => ({ ...row, id: `new-${row.id}` })), ...all]]) assert.equal((await page(given, cursor)).shown[0]?.id, expected)
  assert.deepEqual((await page([], cursor)).answer, { text: '', data: { items: [] }, page: { total: 0, next: null } })
})

test('a cursor works only for its connection, its tool and its question, and says nothing about its place', async () => {
  const all = rows(100)
  const ask = (connection: string, tool: string, asked: Record<string, unknown>, secret = 'one secret') => createPages(secret)(connection, tool, asked)(all, byId, show)
  const cursor = (await ask('grant', 'find', { words: 'a' })).answer.page?.next
  assert.ok(cursor)
  assert.equal(Buffer.from(cursor, 'base64url').includes('row-'), false)
  assert.ok((await ask('grant', 'find', { cursor, words: 'a' })).shown.length)
  const refused = { message: 'This cursor belongs to another question. Ask again without a cursor.' }
  await assert.rejects(ask('other', 'find', { words: 'a', cursor }), refused)
  await assert.rejects(ask('grant', 'wait', { words: 'a', cursor }), refused)
  await assert.rejects(ask('grant', 'find', { words: 'b', cursor }), refused)
  await assert.rejects(ask('grant', 'find', { words: 'a', cursor }, 'another secret'), refused)
  for (const broken of ['', 'x', cursor.slice(1), cursor + 'AAAA', 'x'.repeat(5_000)]) await assert.rejects(ask('grant', 'find', { words: 'a', cursor: broken }), refused)
})

test('a row larger than an answer comes alone and is cut when it is sent, and the next page goes on', async () => {
  const pages = createPages(undefined)
  const all = [{ id: 'large', words: 'x'.repeat(MOST * 2) }, { id: 'small', words: 'x' }]
  const first = await pages('grant', 'find', {})(all, byId, show)
  assert.deepEqual(first.shown.map(({ id }) => id), ['large'])
  const { sent, isWhole } = sentOf(first.answer)
  assert.equal(isWhole, false)
  assert.ok(lengthOf(sent) <= MOST)
  assert.equal(sent.structuredContent?.['total'], 2)
  const second = await pages('grant', 'find', { cursor: sent.structuredContent?.['next'] })(all, byId, show)
  assert.deepEqual([second.shown.map(({ id }) => id), second.answer.page], [['small'], { total: 2, next: null }])
})

test('a page needs a key of its own for each row, and goes on by it: by number, then by text, then by id', async () => {
  const pages = createPages(undefined)
  type Dated = Row & { at: number }
  const all: Dated[] = [[10, 'b'], [9, 'z'], [10, 'a'], [100, 'a']].map(([at, id]) => ({ at: Number(at), id: String(id), words: 'x'.repeat(MOST - 1_000) }))
  const byDate = ({ at, id }: Dated) => [at, id]
  const seen: string[] = []
  for (let cursor: string | null | undefined; cursor !== null;) {
    const { answer, shown } = await pages('grant', 'find', cursor ? { cursor } : {})(all, byDate, show)
    seen.push(...shown.map(row => byDate(row).join()))
    cursor = answer.page?.next
  }
  assert.deepEqual(seen, ['9,z', '10,a', '10,b', '100,a'])
  await assert.rejects(pages('grant', 'find', {})(all, ({ at }) => [at], show), /Two rows of a list have the same key/)
})

const byChange = (newest: number) => ({ at, id }: { at: number; id: string }, last: Key | null): Key => {
  const since = Number(last?.[0] ?? newest)
  return at > since ? [since, 1, at, id] : [since, 0, -at, id]
}

test('a page ends at the most rows a tool asks for, and a key can say what changed since the page before', async () => {
  const pages = createPages(undefined)
  const page = async (given: readonly { at: number; id: string }[], cursor?: string) => {
    const { answer, shown } = await pages('grant', 'find', cursor ? { cursor } : {})(given, byChange(Math.max(...given.map(({ at }) => at))), ({ id }) => ({ text: id, data: { id } }), 2)
    return { ids: shown.map(({ id }) => id), next: answer.page?.next }
  }
  const first = await page([{ at: 1, id: 'a' }, { at: 2, id: 'b' }, { at: 3, id: 'c' }, { at: 4, id: 'd' }])
  assert.deepEqual(first.ids, ['d', 'c'])
  const second = await page([{ at: 5, id: 'a' }, { at: 2, id: 'b' }, { at: 3, id: 'c' }, { at: 6, id: 'd' }], first.next ?? '')
  assert.deepEqual(second.ids, ['b', 'a'])
  const third = await page([{ at: 5, id: 'a' }, { at: 2, id: 'b' }, { at: 3, id: 'c' }, { at: 6, id: 'd' }], second.next ?? '')
  assert.deepEqual(third, { ids: ['d'], next: null })
})

test('a page can end after the longest id there is', async () => {
  const pages = createPages(undefined)
  const all = rows(3, 'x'.repeat(30_000)).map(row => ({ ...row, id: '€'.repeat(500) + row.id }))
  const first = await pages('grant', 'find', {})(all, byId, show)
  assert.ok(first.answer.page?.next)
  assert.equal((await pages('grant', 'find', { cursor: first.answer.page.next })(all, byId, show)).shown[0], all[1])
})

test('a page leaves room for its cursor, however long that is', async () => {
  const all = rows(200, 'x').map(row => ({ ...row, id: '€'.repeat(500) + row.id }))
  const { answer, shown } = await createPages(undefined)('grant', 'find', {})(all, byId, show)
  assert.deepEqual([sentOf(answer).isWhole, shown.length > 50, typeof answer.page?.next], [true, true, 'string'])
})

test('the second page is complete when half of the records have left the scope since the first', async t => {
  const b = await bench(t)
  const owner = await b.c.person()
  const ids = Array.from({ length: 150 }, (_, at) => `one-${String(at).padStart(3, '0')}`)
  await b.put(owner.workspace, [...['launch', 'later'].map(id => ['projects', id, { name: id, team: null, members: [] }] as const), ...ids.map(id => ['issues', id, { title: `${id} ${'word '.repeat(80)}`.trim(), team: null, project: 'launch' }] as const)])
  const { use } = await b.connect(owner, { projects: ['launch'] })
  const page = async (cursor?: unknown) => {
    const { structuredContent } = await use('all', { collection: 'issues', ...(cursor ? { cursor } : {}) })
    assert.ok(structuredContent)
    return { ids: (structuredContent['items'] as { id: string }[]).map(({ id }) => id), next: structuredContent['next'] }
  }
  const first = await page()
  const last = first.ids.length
  assert.ok(last >= 75 && last < 110, String(last))
  assert.deepEqual(first.ids, ids.slice(0, last))
  const moved = await b.records.mutate<string>(owner.workspace, 'browser', ids.slice(last - 75, last).map(id => ({ mutationId: `away-${id}`, op: 'patch', collection: 'issues', id, data: { project: 'later' } })))
  assert.ok(moved.every(({ status }) => status === 'applied'))
  assert.deepEqual(await page(first.next), { ids: ids.slice(last), next: null })
})

test('a tool’s list comes in pages with a cursor that another connection of the same person can’t use', async t => {
  const b = await bench(t)
  const owner = await b.c.person()
  const names = Array.from({ length: 300 }, (_, at) => `${at} ${'word '.repeat(35)}`.trim())
  const issues = names.map((title, at) => ['issues', `one-${at}`, { title, team: null, project: null }] as const)
  for (let from = 0; from < issues.length; from += 100) await b.put(owner.workspace, issues.slice(from, from + 100))
  const [mine, other] = [await b.connect(owner), await b.connect(owner)]
  const first = await mine.use('all', { collection: 'issues' })
  const cursor = first.structuredContent?.['next']
  assert.deepEqual([first.structuredContent?.['total'], typeof cursor], [names.length, 'string'])
  const refused = refusal('This cursor belongs to another question. Ask again without a cursor.')
  assert.deepEqual(await other.use('all', { collection: 'issues', cursor }), refused)
  assert.deepEqual(await mine.use('all', { collection: 'documents', cursor }), refused)
  const seen = textOf(first).split('\n')
  for (let next = cursor; next;) {
    const sent = await mine.use('all', { collection: 'issues', cursor: next })
    seen.push(...textOf(sent).split('\n'))
    next = sent.structuredContent?.['next']
  }
  assert.deepEqual(seen.toSorted(), names.toSorted())
})
