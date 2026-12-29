import test from 'node:test'
import assert from 'node:assert/strict'
import type { AppState } from '../../lib/store.ts'

let hash = '#/team/mkt/issues?tab=all'
const listeners: (() => void)[] = []
globalThis.location = ({
  get hash() { return hash },
  set hash(to: string) { hash = to.startsWith('#') ? to : '#' + to; listeners.forEach(run => run()) },
}) as unknown as Location
globalThis.addEventListener = ((type: string, run: () => void) => { if (type === 'hashchange') listeners.push(run) }) as typeof globalThis.addEventListener

const { getState, update } = await import('../../lib/store.ts')
const { navigate } = await import('../../lib/router.ts')
const { openFromList, takeReturnedIssue } = await import('./issueNav.ts')

update({ session: { workspace: 'one' } as AppState['session'] })

const LIST = '/team/mkt/issues?tab=all'
const openSecond = () => {
  navigate(LIST)
  openFromList('ADV-2', { ids: ['ADV-1', 'ADV-2', 'ADV-3'], to: LIST, crumbs: [] })
}

test('closing an issue returns to it in the list, once', () => {
  openSecond()
  navigate(LIST)
  assert.deepEqual([takeReturnedIssue(), takeReturnedIssue()], ['ADV-2', null])
})

test('after stepping through the list, the last issue seen is the one returned to', () => {
  openSecond()
  navigate('/issue/ADV-3')
  navigate(LIST)
  assert.equal(takeReturnedIssue(), 'ADV-3')
})

test('nothing is returned to while the issue is still open', () => {
  openSecond()
  assert.equal(takeReturnedIssue(), null)
})

for (const [where, path] of [['another page', '/projects'], ['another tab of the list', '/team/mkt/issues?tab=active'], ['an issue outside the list', '/issue/OPS-9']] as const) {
  test('the list opens without a highlighted issue after a visit to ' + where, () => {
    openSecond()
    navigate(path)
    navigate(LIST)
    assert.equal(takeReturnedIssue(), null)
  })
}

test('an issue of one workspace is not returned to in another', () => {
  openSecond()
  const { session } = getState()
  update({ session: { ...session, workspace: 'another' } })
  navigate(LIST)
  assert.equal(takeReturnedIssue(), null)
  update({ session })
})
