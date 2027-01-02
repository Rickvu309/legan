import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { AccountOrder } from '../../../../shared/index.ts'
import { CHANGED, NOT_SAVED, createOrderBook, type SaveAnswer, type Saved } from './orderBook.ts'

const order = (...sources: string[]): AccountOrder => ({ claude: sources.map(source => ({ source })) })
const add = (source: string) => (list: readonly { source: string }[]) => [...list, { source }]
const settled = () => setImmediate()

function server(first: AccountOrder = {}) {
  let row: Saved = { order: first, rev: 1 }
  const tabs = new Set<() => void>()
  const calls: { order: AccountOrder; from: AccountOrder }[] = []
  const write = (next: AccountOrder) => { row = { order: next, rev: row.rev + 1 } }
  const tab = ({ hears = true, answer }: { hears?: boolean; answer?: () => Promise<SaveAnswer> } = {}) => {
    let copy = row
    const listeners = new Set<() => void>()
    const hear = () => { copy = row; for (const fn of listeners) fn() }
    if (hears) tabs.add(hear)
    const book = createOrderBook({
      read: () => copy,
      follow: fn => { listeners.add(fn); return () => void listeners.delete(fn) },
      save: async (next, from) => {
        calls.push({ order: next, from })
        await Promise.resolve()
        if (answer) return answer()
        if (JSON.stringify(from) !== JSON.stringify(row.order)) return { is: 'changed', now: row }
        write(next)
        return { is: 'saved', now: row }
      },
    })
    const seen: AccountOrder[] = []
    book.subscribe(() => seen.push(book.now().order))
    return { book, seen, hear }
  }
  return { tab, calls, row: () => row, write, tell: () => { for (const hear of tabs) hear() } }
}

test('a change shows at once, is saved with what it was made over, and stays without the record', async () => {
  const s = server(order('home'))
  const { book } = s.tab({ hears: false })
  book.change('claude', add('work'))
  assert.deepEqual([book.now().order, book.now().saving], [order('home', 'work'), true])
  await settled()
  assert.deepEqual(s.calls, [{ order: order('home', 'work'), from: order('home') }])
  assert.deepEqual([book.now().order, book.now().saving, book.now().problem], [order('home', 'work'), false, null])
})

test('changes that come fast are saved one after the other, each over the one before', async () => {
  const s = server(order('home'))
  const { book } = s.tab()
  book.change('claude', add('work'))
  book.change('claude', add('key'))
  book.change('codex', add('plan'))
  await settled()
  assert.deepEqual(s.calls.map(({ from }) => from), [order('home'), order('home', 'work'), order('home', 'work', 'key')])
  assert.deepEqual(s.row().order, { ...order('home', 'work', 'key'), codex: [{ source: 'plan' }] })
})

test('when another tab saves, this one shows the new order', () => {
  const s = server(order('home'))
  const { book, seen } = s.tab()
  s.write(order('work', 'home'))
  s.tell()
  assert.deepEqual([book.now().order, seen], [order('work', 'home'), [order('work', 'home')]])
})

test('a change made over an old order is not saved: the newest one shows and the rest of the changes are dropped', async () => {
  const s = server(order('home'))
  const { book } = s.tab({ hears: false })
  s.write(order('work', 'home'))
  book.change('claude', add('key'))
  book.change('claude', add('other'))
  await settled()
  assert.equal(s.calls.length, 1)
  assert.deepEqual(s.row().order, order('work', 'home'))
  assert.deepEqual([book.now().order, book.now().problem, book.now().saving], [order('work', 'home'), CHANGED, false])
  book.change('claude', add('key'))
  await settled()
  assert.deepEqual([s.row().order, book.now().problem], [order('work', 'home', 'key'), null])
})

test('a refusal shows its own words and takes the change back', async () => {
  const s = server(order('home'))
  const { book } = s.tab({ answer: async () => ({ is: 'refused', text: 'Say yes to that first.', now: null }) })
  book.change('claude', add('key'))
  await settled()
  assert.deepEqual([book.now().order, book.now().problem], [order('home'), 'Say yes to that first.'])
})

test('a save that couldn’t be sent takes the change back and says so', async () => {
  const s = server(order('home'))
  const { book } = s.tab({ answer: async () => { throw new Error('away') } })
  book.change('claude', add('key'))
  await settled()
  assert.deepEqual([book.now().order, book.now().problem], [order('home'), NOT_SAVED])
  book.forget()
  assert.equal(book.now().problem, null)
})

test('an older record that arrives after the answer doesn’t bring the old order back', async () => {
  const s = server(order('home'))
  const { book, hear } = s.tab({ hears: false })
  book.change('claude', list => list.slice(1))
  await settled()
  assert.deepEqual(book.now().order, { claude: [] })
  hear()
  s.write(order('later'))
  hear()
  assert.deepEqual(book.now().order, order('later'))
})
