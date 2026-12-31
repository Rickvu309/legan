import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpecProposal, SpecRevision, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { eventsOf } from './events.ts'

test('a requirement’s activity lists only what happened with it, oldest first', () => {
  const step = { by: 'an', agent: { id: 'one', name: 'Claude Code' } }
  const other = { by: 'an', agent: { id: 'two', name: 'Codex' } }
  const revisions = [
    { id: 'b:1', kind: 'blueprint', key: 'BP-1', cause: 'approved', requirements: [{ id: 'r', revision: 2 }], at: '2027-01-03', ...other },
    { id: 'c:1', kind: 'blueprint', key: 'BP-2', cause: 'approved', requirements: [{ id: 'other', revision: 1 }], at: '2027-01-03' },
    { id: 'd:1', kind: 'blueprint', key: 'BP-3', cause: 'proposal', requirements: [{ id: 'r', revision: 2 }], at: '2027-01-02' },
    { id: 'e:1', kind: 'blueprint', key: 'BP-4', cause: 'proposal', requirements: [{ id: 'r', revision: 2 }], at: '2027-01-02', approved: { at: '2027-01-06', ...step } },
    { id: 'r:2', kind: 'requirement', key: 'REQ-1', cause: 'approved', requirements: [], at: '2027-01-03' },
  ] as unknown as SpecRevision[]
  const workOrders = [
    { id: 'w', key: 'WO-1', createdAt: '2027-01-04', pins: { requirements: [{ id: 'r', revision: 2 }] } },
    { id: 'x', key: 'WO-2', createdAt: '2027-01-02', pins: { requirements: [{ id: 'other', revision: 1 }] } },
  ] as unknown as WorkOrder[]
  const proposals = [{ id: 'p', of: 'r', state: 'accepted', order: 'w', attempt: 'a', decidedAt: '2027-01-05' }, { id: 'q', of: 'r', state: 'proposed', order: 'w', attempt: 'a', decidedAt: null }] as unknown as SpecProposal[]
  const attempts = [{ id: 'a', n: 1 }] as unknown as WorkAttempt[]
  const events = eventsOf({ id: 'r', createdAt: '2027-01-01' }, { revisions, workOrders, proposals, attempts })
  assert.deepEqual(events.map(e => e.step), [undefined, other, undefined, undefined, step])
  assert.deepEqual(events.map(e => e.text), [
    'created the requirement', 'approved BP-1 with revision 2', 'added WO-1', 'accepted a change from WO-1, attempt 1', 'approved BP-4 with revision 2',
  ])
})
