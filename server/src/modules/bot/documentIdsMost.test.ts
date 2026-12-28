import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, Queryable } from '../../platform/index.ts'
import { createShown, MOST_IDS, MOST_PLACES, withoutDocumentIds } from './documentIds.ts'

const idOf = (n: number) => `doc-${String(n).padStart(14, 'a0')}`
const isClosed = (id: string) => Number(id.at(-1)) % 2 === 1
const titleOf = (id: string) => `${isClosed(id) ? 'Salary' : 'Rules'} ${id.slice(-3)}`

function reader() {
  const asked: string[][] = []
  const answer = <T>(ids: readonly string[], value: T) => {
    asked.push([...ids])
    return Promise.resolve(value)
  }
  const shown = createShown({} as Queryable, {
    known: (_account, ids) => answer(ids, [...ids]),
    closedIssues: (_account, ids) => answer(ids, new Set<string>()),
    closedDocuments: (_account, ids) => answer(ids, new Map(ids.filter(isClosed).map(id => [id, []]))),
    list: (async (_account: AccountId, _collection: string, { ids = [] }: { ids?: readonly string[] } = {}) => answer(ids, ids.map(id => ({ id, data: { title: titleOf(id) } })))) as never,
    isOutside: () => false,
  }, { unjudged: (_q, _account, ids) => answer(ids, []) })
  return { asked, show: async (...texts: string[]) => texts.map(await shown('acc' as AccountId, texts)) }
}

test('a text shows titles for the first documents it names, up to a limit, and only those are looked up', async () => {
  const { asked, show } = reader()
  const ids = Array.from({ length: MOST_IDS * 3 }, (_, n) => idOf(n))
  const [shown = ''] = await show([...ids, ...ids].map(id => `- see ${id}`).join('\n'))
  assert.ok(asked.length > 0)
  for (const some of asked) assert.ok(some.length <= MOST_IDS && some.every(id => ids.indexOf(id) < MOST_IDS))
  const lines = ids.map((id, n) => `- see ${n >= MOST_IDS ? id : isClosed(id) ? 'a document' : titleOf(id)}`)
  assert.equal(shown, [...lines, ...lines].join('\n'))
  assert.doesNotMatch(shown, /Salary/)
})

test('the limit holds for each text on its own, also when another one names the same document', async () => {
  const { asked, show } = reader()
  const texts = [0, 1, 2].map(from => Array.from({ length: MOST_IDS + 10 }, (_, n) => idOf(from * MOST_IDS + n)).join('\n'))
  const shown = await show(...texts)
  assert.ok(asked.every(ids => ids.length <= MOST_IDS * texts.length))
  assert.deepEqual(shown.map(text => text.match(/doc-\w+/g)), texts.map(text => text.split('\n').slice(MOST_IDS)))
  assert.doesNotMatch(shown.join('\n'), /Salary/)
})

test('in brackets and links too, a document past the limit keeps its id and never shows its title', async () => {
  const { show } = reader()
  const first = Array.from({ length: MOST_IDS }, (_, n) => idOf(n)).join('\n')
  const [open, closed] = [idOf(500), idOf(501)]
  const [shown = ''] = await show(`${first}\nThe rules (${open}) and the pay (${closed}, today), [this](${closed})`)
  assert.equal(shown.split('\n').at(-1), `The rules (${open}) and the pay (${closed}, today), [this](${closed})`)
})

test('a text shows titles in the first places that name a document, up to a limit, and reads as it was written after that', async () => {
  const { asked, show } = reader()
  const line = `Rules (${idOf(2)}) and ${idOf(3)}`
  const later = `${idOf(4)} and ${idOf(5)}`
  const [shown = ''] = await show([...Array(MOST_PLACES / 2).fill(line), line, later].join('\n'))
  const lines = shown.split('\n')
  assert.deepEqual(new Set(lines.slice(0, MOST_PLACES / 2)), new Set(['Rules (Rules 0a2) and a document']))
  assert.deepEqual(lines.slice(MOST_PLACES / 2), [line, later])
  assert.ok(asked.every(ids => ids.every(id => [idOf(2), idOf(3)].includes(id))))
})

test('a title is said once on its line, however far away it stands, and a longer id wins over a shorter one', () => {
  const titles = new Map([['doc-1', 'Memo'], ['doc-1-b', 'Memo B']])
  const far = ' and so on'.repeat(500)
  assert.equal(withoutDocumentIds(`Memo${far} (doc-1) stays`, titles), `Memo${far} stays`)
  assert.equal(withoutDocumentIds(`Rules${far} (doc-1) stay`, titles), `Rules${far} (Memo) stay`)
  assert.equal(withoutDocumentIds('Take doc-1-b, then doc-1', titles), 'Take Memo B, then Memo')
})
