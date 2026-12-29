import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Feedback } from '../../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../../lib/testing/drivePage.ts'

const { OverlayHost } = await import('../../../design-system/index.ts')
const { getState, update } = await import('../../../lib/store.ts')
const { recordSaved } = await import('../kit/useEdits.ts')
const { currentItems, setItemStatus } = await import('./actions.ts')

function start(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-12T02:00:00.000Z') })
  emptyWorkspace()
  update({ feedback: [1, 2, 3].map((n): Feedback => ({ id: `f${n}`, key: `FB-${n}`, project: 'p', title: 'Đặt hàng: bàn ghế', body: [], type: 'other', status: 'new', source: '', from: '', receivedAt: '2027-01-11T02:00:00.000Z', theme: null, labels: [], files: [], createdAt: '' })) })
  const page = drive(OverlayHost, {}, ['Host'])
  t.after(page.leave)
  return {
    dismiss: (id: string) => setItemStatus(currentItems([id]), 'dismissed'),
    undo: () => { page.press('z', { metaKey: true }) },
    wait: (seconds: number) => t.mock.timers.tick(seconds * 1000),
    message: () => [...items(page.shown())].flatMap(item => {
      const entry = item.props?.['item'] as { message: string; closing?: boolean } | undefined
      return entry && !entry.closing ? [entry.message] : []
    }).at(-1),
    async dismissed() {
      for (const { id } of getState().feedback!) await recordSaved('feedback', id)
      return getState().feedback!.filter(item => item.status === 'dismissed').map(item => item.id)
    },
  }
}

test('Undo in Feedback brings back the step before when it is younger than a minute', async t => {
  const { dismiss, undo, wait, message, dismissed } = start(t)
  dismiss('f1')
  wait(50)
  dismiss('f2')
  wait(9)
  undo()
  assert.deepEqual([await dismissed(), message()], [['f1'], 'FB-1 dismissed'])
  undo()
  assert.deepEqual([await dismissed(), message()], [[], 'Undone'])
})

test('Undo in Feedback leaves a step alone that is a minute old, and every step before it', async t => {
  const { dismiss, undo, wait, message, dismissed } = start(t)
  dismiss('f1')
  wait(1)
  dismiss('f2')
  wait(59)
  dismiss('f3')
  wait(1)
  undo()
  assert.deepEqual([await dismissed(), message()], [['f1', 'f2'], 'Undone'])
  undo()
  assert.deepEqual(await dismissed(), ['f1', 'f2'])
  dismiss('f3')
  undo()
  assert.deepEqual([await dismissed(), message()], [['f1', 'f2'], 'Undone'])
})
