import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { eventsOf } from './events.ts'

const revision = (key: string, n: number, at: string, requirements: SpecRevision['requirements'] = []): SpecRevision =>
  ({ id: `${key}:${n}`, kind: key.startsWith('BP') ? 'blueprint' : 'requirement', of: key, key, project: 'p', n, title: key, criteria: [], requirements, mark: '', at, by: 'an', cause: 'approved' })

test('activity names each approved revision, the requirement revisions it covers and the work orders made from it', () => {
  const revisions = [
    revision('BP-1', 2, '2026-12-03', [{ id: 'REQ-1', revision: 2 }]), revision('BP-1', 1, '2026-12-01', [{ id: 'REQ-1', revision: 1 }]),
    revision('REQ-1', 1, '2026-12-01'), revision('REQ-1', 2, '2026-12-03'), revision('BP-2', 1, '2026-12-01'),
  ]
  const workOrders = [{ id: 'w', key: 'WO-1', createdAt: '2026-12-02', pins: { blueprint: { id: 'BP-1', revision: 1 }, requirements: [], at: '' } }] as unknown as WorkOrder[]
  assert.deepEqual(eventsOf({ id: 'BP-1', createdAt: '2026-11-30' }, { revisions, workOrders }).map(e => e.text), [
    'created the blueprint', 'approved revision 1 with REQ-1 revision 1', 'added WO-1 from revision 1', 'approved revision 2 with REQ-1 revision 2',
  ])
})

test('activity names the agent of a step only where the record has one', () => {
  const step = { by: 'an', agent: { id: 'grant', name: 'Claude Code' } }
  const revisions = [revision('BP-1', 1, '2026-12-01'), { ...revision('BP-1', 2, '2026-12-03'), ...step }]
  const workOrders = [{ id: 'w', key: 'WO-1', createdAt: '2026-12-02', createdBy: step, pins: { blueprint: { id: 'BP-1', revision: 1 }, requirements: [], at: '' } }] as unknown as WorkOrder[]
  assert.deepEqual(eventsOf({ id: 'BP-1', createdAt: '2026-11-30' }, { revisions, workOrders }).map(e => e.step), [undefined, undefined, step, step])
  assert.deepEqual(eventsOf({ id: 'BP-1', createdAt: '2026-11-30', createdBy: step }, { revisions: [], workOrders: [] }).map(e => e.step), [step])
})

test('activity lists the approval of a revision that a review made, at the time of the approval', () => {
  const step = { by: 'an', agent: { id: 'grant', name: 'Claude Code' } }
  const made: SpecRevision = { ...revision('BP-1', 2, '2026-12-03'), cause: 'proposal' }
  const list = (last: SpecRevision) => eventsOf({ id: 'BP-1', createdAt: '2026-11-30' }, { revisions: [revision('BP-1', 1, '2026-12-01'), last], workOrders: [] }).slice(1).map(({ text, at, step: by }) => ({ text, at, step: by }))
  const first = { text: 'approved revision 1', at: '2026-12-01', step: undefined }
  assert.deepEqual(list(made), [first])
  assert.deepEqual(list({ ...made, approved: { ...step, at: '2026-12-05' } }), [first, { text: 'approved revision 2', at: '2026-12-05', step }])
})
