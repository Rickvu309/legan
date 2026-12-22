import assert from 'node:assert/strict'
import { test } from 'node:test'
import { foldRun, type StoredEvent } from './fold.ts'

const RUN = 'run_live'
const stored = (...list: Record<string, unknown>[]): StoredEvent[] =>
  list.map(({ type, ...data }, i) => ({ seq: i + 1, type: String(type), at: new Date(Date.UTC(2026, 11, 22, 9, 0, i)).toISOString(), data }))
const view = (events: StoredEvent[], state = 'running') => foldRun(RUN, state, null, events).activities.map(a => [a.id, a.type, a.body ?? a.action?.detail, a.action?.state])

const reply = [
  { type: 'started', sessionId: 's', model: 'sonnet' },
  { type: 'textDelta', id: 'text-1', text: 'The total ' },
  { type: 'textDelta', id: 'text-1', text: 'is 4' },
  { type: 'textDelta', id: 'text-1', text: '2.' },
  { type: 'text', id: 'text-1', text: 'The total is 42.' },
  { type: 'done', text: 'The total is 42.' },
]

test('a reply shows the text streamed so far after a reload, and settles into one response with the same id', () => {
  assert.deepEqual(view(stored(...reply.slice(0, 3))), [[`${RUN}:text-1`, 'thought', 'The total is 4', undefined]])
  assert.deepEqual(view(stored(...reply.slice(0, 5))), [[`${RUN}:text-1`, 'thought', 'The total is 42.', undefined]])
  assert.deepEqual(view(stored(...reply), 'done'), [[`${RUN}:text-1`, 'response', 'The total is 42.', undefined]])
})

test('the final text replaces what streamed, so a cleaned path or a lost piece never stays on screen', () => {
  const events = stored({ type: 'started' }, { type: 'textDelta', id: 'text-1', text: 'Saved to brie' }, { type: 'text', id: 'text-1', text: 'Saved to brief.md.' }, { type: 'text', text: 'An older runner' })
  assert.deepEqual(view(events).map(a => a[2]), ['Saved to brief.md.', 'An older runner'])
})

test('a file being written shows its line count growing, and the finished step keeps its own count', () => {
  const writing = [
    { type: 'started' },
    { type: 'step', id: 'toolu_1', tool: 'Write', label: 'Writing brief.md', detail: '' },
    { type: 'writeDelta', id: 'toolu_1', text: '# Brief\n\nOne' },
    { type: 'writeDelta', id: 'toolu_1', text: '\nTwo\n' },
  ]
  assert.deepEqual(view(stored(...writing.slice(0, 3))), [[`${RUN}:toolu_1`, 'action', '3 lines', 'active']])
  assert.deepEqual(view(stored(...writing)), [[`${RUN}:toolu_1`, 'action', '4 lines', 'active']])
  const done = stored(...writing, { type: 'stepDone', id: 'toolu_1', ok: true, label: 'Wrote brief.md', detail: '4 lines' }, { type: 'writeDelta', id: 'toolu_1', text: 'late' })
  assert.deepEqual(view(done), [[`${RUN}:toolu_1`, 'action', '4 lines', 'done']])
  assert.ok(!JSON.stringify(foldRun(RUN, 'running', null, done)).includes('Two'), 'the written text is not copied into the session')
})

test('written text with no step, and a step cut off before its result, end honestly', () => {
  const events = stored({ type: 'started' }, { type: 'writeDelta', id: 'toolu_9', text: 'orphan' }, { type: 'step', id: 'toolu_2', tool: 'Write', label: 'Writing half.md', detail: '' }, { type: 'stepDone', id: 'toolu_2', ok: false }, { type: 'done', text: 'Done.' })
  assert.deepEqual(view(events, 'done'), [[`${RUN}:toolu_2`, 'action', '', 'failed'], [`${RUN}-end`, 'response', 'Done.', undefined]])
})
