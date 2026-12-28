import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLog, newId, type AccountId, type Clock } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { exportFile, inTurn } from './convert.ts'
import { CONVERT_LIMITS, CONVERT_TURNS } from './limits.ts'
import type { DocumentBody } from './model.ts'
import { createPageCheck } from './pages.ts'
import { createPictures, type DrawnPicture, type Pictures } from './pictures.ts'
import { png } from './pictures.testkit.ts'
import { TOOLS } from './tools.ts'

const ACCOUNT = 'acc_pages' as AccountId
const FOUND = { says: 'Confirm the handover.', where: 'Next steps', source: 'Mai, 12 Jan', quote: '' }
const LISTED = { ran: true as const, entries: [FOUND] }
const TWO_PAGES = ['The file is 2 pages long, not one. Shorten it before you send it, or ask Legan to.', FOUND.says]
const AS_IT_IS: Pick<Pictures, 'draw'> = { draw: async (_account, body) => body }

const points = (count: number): DocumentBody => Array.from({ length: count }, (_, i) => ({ type: 'p' as const, id: `p${i}`, text: 'A point.' }))

function counting(pictures: Pick<Pictures, 'draw'> = AS_IT_IS) {
  const warned: unknown[] = []
  const clock = { now: () => new Date(0) } as Clock
  const check = createPageCheck({ clock, log: { ...createLog(), warn: (event, fields) => warned.push([event, fields?.['reason']]) } }, {} as WorkspaceHandle, pictures as Pictures)
  const count = (body: DocumentBody, ms = 15_000) => check(ACCOUNT, { id: 'run-1', until: performance.now() + ms }, TOOLS.find(tool => tool.onePage) ?? null, { kind: 'document', data: {}, title: 'Lease', content: { body } }, LISTED)
  return { count, warned }
}

const whileTaken = async <T>(work: () => Promise<T>): Promise<T> => {
  const gate = Promise.withResolvers<void>()
  const held = Array.from({ length: CONVERT_LIMITS.concurrent }, () => inTurn(() => gate.promise, { line: 'downloads', account: 'held' }))
  try {
    return await work()
  } finally {
    gate.resolve()
    await Promise.all(held)
  }
}

test('a count that gets no turn gives up when the time of the message is over, and says nothing about pages', async () => {
  const { count, warned } = counting()
  await whileTaken(async () => assert.deepEqual(await count(points(50), 50), LISTED))
  assert.deepEqual(warned, [['documents.pages_not_counted', 'busy']])
  assert.deepEqual((await count(points(50))).entries?.map(({ says }) => says), TWO_PAGES)
})

test('a count waits with the finished reports: it takes no place of a download, and a waiting download follows four counts', async () => {
  const order: string[] = []
  const { count, warned } = counting({ draw: async (_account, body) => {
    order.push('count')
    return body
  } })
  const { counts, downloads } = await whileTaken(async () => ({
    downloads: Array.from({ length: CONVERT_TURNS.waitingEach }, () => inTurn(async () => void order.push('download'), { line: 'downloads', account: ACCOUNT })),
    counts: Array.from({ length: CONVERT_TURNS.waitingEach + 1 }, () => count(points(50), 60_000)),
  }))
  await Promise.all(downloads)
  for (const { entries } of await Promise.all(counts)) assert.deepEqual(entries?.map(({ says }) => says), TWO_PAGES)
  assert.deepEqual(order.slice(0, 5), ['count', 'count', 'count', 'count', 'download'])
  assert.deepEqual(warned, [])
})

test('a count that finds its line full says nothing about pages, at once', async () => {
  const { count, warned } = counting()
  const waiting = await whileTaken(async () => {
    const reports = Array.from({ length: CONVERT_TURNS.waiting }, () => inTurn(async () => undefined, { line: 'results', account: 'reports' }))
    const from = performance.now()
    assert.deepEqual(await count(points(50)), LISTED)
    assert.ok(performance.now() - from < 5_000)
    return reports
  })
  await Promise.all(waiting)
  assert.deepEqual(warned, [['documents.pages_not_counted', 'busy']])
})

test('pages are counted with the pictures that the PDF shows', async () => {
  const file = newId('file')
  const image = { type: 'png' as const, bytes: new Uint8Array(png(800, 1000)) }
  const picture: DrawnPicture = { type: 'picture', id: 'pic', file, alt: '', width: 800, height: 1000 }
  const body: DocumentBody = [...points(20), picture]
  const drawn: DocumentBody = [...points(20), { ...picture, image } as DrawnPicture]
  const { bytes } = await exportFile({ op: 'pdf', title: 'Lease', body: drawn, template: null, at: new Date(0).toISOString() })
  assert.equal(Buffer.from(bytes).toString('latin1').match(/\/Type \/Page\b/g)?.length, 2)
  assert.deepEqual((await counting({ draw: async () => drawn }).count(body)).entries?.map(({ says }) => says), TWO_PAGES)
  assert.deepEqual(await counting().count(body), LISTED)
})

test('a count whose pictures never come ends in its own time, says nothing about pages and gives its turn back', async t => {
  const { timeout } = AbortSignal
  t.mock.method(AbortSignal, 'timeout', () => timeout.call(AbortSignal, 20))
  const pictures = createPictures({ origins: async () => [], open: () => new Promise(() => undefined), readLimitMs: () => 60_000, isGone: () => false })
  const { count, warned } = counting(pictures)
  assert.deepEqual(await count([...points(50), { type: 'picture', id: 'pic', file: newId('file'), alt: '', width: 8, height: 10 }]), LISTED)
  assert.deepEqual(warned, [['documents.pages_not_counted', 'busy']])
  assert.deepEqual((await count(points(50))).entries?.map(({ says }) => says), TWO_PAGES)
})
