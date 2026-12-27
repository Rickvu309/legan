import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLog, type AccountId, type Clock } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { inTurn } from './convert.ts'
import { CONVERT_LIMITS } from './limits.ts'
import { createPageCheck } from './pages.ts'
import type { Pictures } from './pictures.ts'
import { TOOLS } from './tools.ts'

const ACCOUNT = 'acc_pages' as AccountId
const FOUND = { says: 'Confirm the handover.', where: 'Next steps', source: 'Mai, 12 Jan', quote: '' }
const LISTED = { ran: true as const, entries: [FOUND] }

test('a count that gets no turn gives up when the time of the message is over, and says nothing about pages', async () => {
  const warned: unknown[] = []
  const clock = { now: () => new Date(0) } as Clock
  const check = createPageCheck({ clock, log: { ...createLog(), warn: (event, fields) => warned.push([event, fields?.['reason']]) } }, {} as WorkspaceHandle, { draw: async (_account, body) => body } as Pictures)
  const body = Array.from({ length: 50 }, (_, i) => ({ type: 'p' as const, id: `p${i}`, text: 'A point.' }))
  const count = (ms: number) => check(ACCOUNT, { id: 'run-1', until: performance.now() + ms }, TOOLS.find(tool => tool.onePage) ?? null, { kind: 'document', data: {}, title: 'Lease', content: { body } }, LISTED)
  const gate = Promise.withResolvers<void>()
  const held = Array.from({ length: CONVERT_LIMITS.concurrent }, () => inTurn(() => gate.promise, { line: 'downloads', account: ACCOUNT }))
  try {
    assert.deepEqual(await count(50), LISTED)
  } finally {
    gate.resolve()
    await Promise.all(held)
  }
  assert.deepEqual(warned, [['documents.pages_not_counted', 'busy']])
  assert.deepEqual((await count(15_000)).entries?.map(({ says }) => says), ['The file is 2 pages long, not one. Shorten it before you send it, or ask Legan to.', FOUND.says])
})
