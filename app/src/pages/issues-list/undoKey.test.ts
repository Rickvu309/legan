import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace } from '../../lib/testing/drivePage.ts'

const { OverlayHost, toast } = await import('../../design-system/index.ts')
const { getState, update } = await import('../../lib/store.ts')
const { navigate } = await import('../../lib/router.ts')
const { IssuesPage } = await import('./IssuesPage.tsx')

test('an issue deleted with the keyboard comes back with the keyboard', () => {
  const { team } = emptyWorkspace()
  update({ issues: ['FIN-1', 'FIN-2'].map((id): Issue => ({ id, team, title: 'Đặt hàng: bàn ghế', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p' })) })
  navigate(`/team/${team}/issues`)
  const messages = drive(OverlayHost, {}, ['Host'])
  const page = drive(IssuesPage, { mode: 'team', params: { id: team }, query: {} })
  page.press('j')
  page.press('Backspace', { metaKey: true })
  assert.equal(getState().issues.length, 1)
  messages.press('z', { metaKey: true })
  assert.equal(getState().issues.length, 2)
  messages.leave()
})

test('the key for Undo takes the newest message that offers it, each message once, and nothing after that', () => {
  const messages = drive(OverlayHost, {}, ['Host'])
  const undone: string[] = []
  toast('Saved the first', { action: 'Undo', onAction: () => { undone.push('first') } })
  toast('Accepted', { action: 'View', onAction: () => { undone.push('view') }, undo: () => { undone.push('second') } })
  toast('Created', { action: 'View', onAction: () => { undone.push('view') } })
  for (let n = 0; n < 4; n++) messages.press('z', { ctrlKey: true })
  assert.deepEqual(undone, ['second', 'first'])
  messages.leave()
})
