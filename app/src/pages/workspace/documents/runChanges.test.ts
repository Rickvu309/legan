import assert from 'node:assert/strict'
import test from 'node:test'
import type { Block, DocumentVersion, Slide } from '../../../../../shared/index.ts'
import { changesText, diffSlides, markedIds, overflowKeys, parseReviewed, insertedSpans, reviewSteps, reviewedKey, runEntries, runSpan, stepCount } from './runChanges.ts'

const v = (n: number, extra: Partial<DocumentVersion> = {}) => ({ document: 'd1', n, reason: 'edit', rev: n, at: `2026-12-16T09:${String(n).padStart(2, '0')}:00Z`, applied: true, ...extra }) as DocumentVersion

test('the version before a run is the newest one older than the run’s first version', () => {
  const versions = [v(1), v(2), v(3, { reason: 'agent', run: 'r1' }), v(4, { reason: 'agent', run: 'r1' }), v(5, { reason: 'agent', run: 'r1' })]
  const span = runSpan(versions)!
  assert.equal(span.run, 'r1')
  assert.equal(span.after.n, 5)
  assert.equal(span.before!.n, 2)
  assert.equal(span.current, true)
})

test('a later edit by a person leaves the run’s version no longer current', () => {
  const span = runSpan([v(1), v(2, { reason: 'agent', run: 'r1' }), v(3)])!
  assert.equal(span.after.n, 2)
  assert.equal(span.current, false)
})

test('a version that was not applied is neither the run’s result nor the version before it', () => {
  const versions = [v(1), v(2, { applied: false }), v(3, { reason: 'agent', run: 'r1' }), v(4, { reason: 'agent_not_applied', run: 'r2', applied: false })]
  const span = runSpan(versions)!
  assert.equal(span.after.n, 3)
  assert.equal(span.before!.n, 1)
  assert.equal(span.current, true)
})

test('a run that created the document has nothing before it', () => {
  const span = runSpan([v(1, { reason: 'agent', run: 'r1' })])!
  assert.equal(span.before, null)
})

test('asking for one version finds the run that made it, even an older one', () => {
  const versions = [v(1, { reason: 'agent', run: 'r1' }), v(2, { reason: 'agent', run: 'r2' }), v(3, { reason: 'agent', run: 'r3' })]
  const span = runSpan(versions, 2)!
  assert.equal(span.run, 'r2')
  assert.equal(span.before!.n, 1)
  assert.equal(span.current, false)
  assert.equal(runSpan(versions, 9), null)
  assert.equal(runSpan([v(1)], 1), null)
})

test('no versions, or none from a run, gives no span', () => {
  assert.equal(runSpan(undefined), null)
  assert.equal(runSpan([v(1), v(2)]), null)
})

const s = (id: string, title: string, extra: Partial<Slide> = {}) => ({ id, layout: 'action', title, body: '', ...extra }) as Slide

test('slides are matched by id: edited, added and removed slides are told apart', () => {
  const before = [s('a', 'Cover'), s('b', 'Old answer'), s('c', 'Dropped'), s('d', 'Same')]
  const after = [s('a', 'Cover'), s('b', 'New answer'), s('d', 'Same'), s('e', 'New slide')]
  const entries = diffSlides(before, after)
  assert.deepEqual(entries.map(e => [e.kind, e.slide.id]), [['same', 'a'], ['changed', 'b'], ['removed', 'c'], ['same', 'd'], ['added', 'e']])
})

test('a removed first slide comes before the slides that stayed', () => {
  const entries = diffSlides([s('x', 'Gone'), s('a', 'Kept')], [s('a', 'Kept')])
  assert.deepEqual(entries.map(e => [e.kind, e.slide.id]), [['removed', 'x'], ['same', 'a']])
})

test('marked ids hold only blocks and slides that are on the page now', () => {
  const blocks = runEntries('document', [{ id: 'p1', type: 'p', text: 'Send on Jan 15.' }, { id: 'p2', type: 'p', text: 'Drop this.' }],
    [{ id: 'p1', type: 'p', text: 'Send on Jan 16.' }, { id: 'p3', type: 'p', text: 'New line.' }])
  assert.deepEqual([...markedIds(blocks)].toSorted(), ['p1', 'p3'])
  const slides = runEntries('deck', [s('a', 'One'), s('b', 'Two')], [s('a', 'One, edited')])
  assert.deepEqual([...markedIds(slides)], ['a'])
})

test('the change count reads as a phrase', () => {
  assert.equal(changesText(1), '1 change')
  assert.equal(changesText(3), '3 changes')
})

test('each document keeps its reviewed version under its own key', () => {
  assert.equal(reviewedKey('d1'), 'legan.reviewed.d1')
  assert.notEqual(reviewedKey('d1'), reviewedKey('d2'))
})

test('a stored reviewed version reads back as a whole number, or 0 when missing or bad', () => {
  assert.equal(parseReviewed('4'), 4)
  assert.equal(parseReviewed(null), 0)
  assert.equal(parseReviewed(''), 0)
  assert.equal(parseReviewed('x'), 0)
  assert.equal(parseReviewed('2.5'), 0)
  assert.equal(parseReviewed('-1'), 0)
})

test('past the limit, the oldest reviewed keys go and other keys stay', () => {
  const keys = ['theme', ...Array.from({ length: 6 }, (_, i) => reviewedKey('d' + i))]
  assert.deepEqual(overflowKeys(keys, reviewedKey('d5'), 4), [reviewedKey('d0'), reviewedKey('d1')])
  assert.deepEqual(overflowKeys(keys, reviewedKey('d9'), 10), [])
})

const block = (id: string, text: string): Block => ({ id, type: 'p', text })

test('removed blocks sit before the next block that is still there, one step per place', () => {
  const entries = runEntries('document', [block('a', 'Apple pie'), block('b', 'Banana bread'), block('c', 'Cherry tart'), block('d', 'Date loaf')], [block('a', 'Apple pie'), block('d', 'Date loaf'), block('e', 'Elder cordial')])
  const steps = reviewSteps(entries)
  assert.deepEqual(steps.map(s => [s.kind, s.id ?? s.anchor!.id, s.anchor?.edge]), [['removed', 'd', 'start'], ['added', 'e', undefined]])
  assert.deepEqual(steps[0]!.items!.map(b => b.id), ['b', 'c'])
  assert.equal(stepCount(entries), 2)
})

test('blocks removed at the end sit after the last block', () => {
  const steps = reviewSteps(runEntries('document', [block('a', 'Apple pie'), block('b', 'Banana bread')], [block('a', 'Apple pie')]))
  assert.deepEqual(steps.map(s => s.anchor), [{ id: 'a', edge: 'end' }])
})

test('steps skip blocks that are gone from the page now, and removals move to the next one still there', () => {
  const entries = runEntries('document', [block('a', 'Apple pie'), block('b', 'Banana bread'), block('c', 'Cherry tart')], [block('a', 'Apple pie is warm'), block('c', 'Cherry tart')])
  const steps = reviewSteps(entries, new Set(['c']))
  assert.deepEqual(steps.map(s => [s.kind, s.anchor?.id]), [['removed', 'c']])
})

test('a removed slide sits after the last slide that is still there', () => {
  const s = (id: string, title: string) => ({ id, layout: 'action', title }) as Slide
  const steps = reviewSteps(diffSlides([s('a', 'A'), s('b', 'B')], [s('a', 'A'), s('n', 'N')]))
  assert.deepEqual(steps.map(x => [x.kind, x.id ?? x.anchor!.id, x.anchor?.edge]), [['removed', 'n', 'start'], ['added', 'n', undefined]])
})

const spansOf = (before: string, after: string) => {
  const [entry] = runEntries('document', [block('a', before)], [block('a', after)])
  return insertedSpans((entry as { parts: Parameters<typeof insertedSpans>[0] }).parts).map(([start, end]) => after.slice(start, end))
}

test('a changed number keeps its punctuation out of the highlight', () => {
  assert.deepEqual(spansOf('Send to 200 people on Jan 14.', 'Send to 248 people on Jan 15.'), ['248', '15'])
})

test('new punctuation is highlighted with its word', () => {
  assert.deepEqual(spansOf('Send it on Monday', 'Send it on Tuesday.'), ['Tuesday.'])
})

test('asking for a kept version that was not applied compares it with the current text', () => {
  const versions = [v(1), v(2, { reason: 'agent', run: 'r1' }), v(3), v(4, { reason: 'agent_not_applied', run: 'r2', applied: false })]
  const span = runSpan(versions, 4)!
  assert.equal(span.after.n, 4)
  assert.equal(span.before!.n, 3)
  assert.equal(span.run, 'r2')
  assert.equal(span.current, false)
  assert.equal(span.kept, true)
  assert.equal(runSpan(versions, 2)!.kept, undefined)
  assert.equal(runSpan(versions)!.after.n, 2)
  assert.equal(runSpan([v(1, { applied: false })], 1), null)
})

test('a table with one new amount is one step of the review', () => {
  const costs = (chairs: string) => ({ id: 't', type: 'table' as const, rows: [['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ'], ['Ghế', chairs]] })
  const entries = runEntries('document', [costs('7.500.000 đ')], [costs('8.200.000 đ')])
  assert.equal(stepCount(entries), 1)
  assert.deepEqual(reviewSteps(entries).map(step => [step.kind, step.id]), [['changed', 't']])
})

test('a block Legan only moved is one step of the review, and is marked', () => {
  const line = (id: string, text: string) => ({ id, type: 'p' as const, text })
  const [a, b, c] = [line('a', 'Chi phí của tháng này.'), line('b', 'Lịch làm việc.'), line('c', 'Người phụ trách.')]
  const entries = runEntries('document', [a, b, c], [b, c, a])
  assert.deepEqual(reviewSteps(entries).map(step => [step.kind, step.id]), [['moved', 'a']])
  assert.deepEqual([...markedIds(entries)], ['a'])
})
