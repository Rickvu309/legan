import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'

const design = `
export { findsIn } from './foundations/fold.ts'
export const STATUSES = [{ id: 'todo', label: 'Todo' }], PRIORITIES = [], LABEL_COLORS = ['#000000'], formatDate = String, toast = () => {}
`
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: design }
    if (url.endsWith('/lib/drafts.ts')) return { format: 'module', shortCircuit: true, source: 'export const useDraft = null' }
    return next(url, context)
  },
})
globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { getState, startStore, update } = await import('../../lib/store.ts')
const { myIssuesFor, shownTabs } = await import('./model.ts')
hooks.deregister()

const issue = (id: string, fields: Partial<Issue> = {}): Issue => ({ id, team: null, title: id, status: 'todo', priority: 'none', creator: null, assignee: null, labels: [], ...fields })
const OWNER = 'mv'
const MEMBER = 'acct_1'

function as(me: string) {
  startStore([{ data: { settings: { preferences: {} } } } as unknown as Parameters<typeof startStore>[0][number]])
  const [first] = getState().people
  update(s => ({
    session: { ...s.session, me },
    people: [OWNER, MEMBER].map(id => ({ ...first!, id, name: id === OWNER ? 'Ana Ruiz' : 'Linh Tran', first: id === OWNER ? 'Ana' : 'Linh' })),
    issues: [issue('A-1', { assignee: OWNER }), issue('A-2', { creator: OWNER }), issue('A-3', { assignee: MEMBER }), issue('A-4', { creator: MEMBER }), issue('A-5')],
    activity: {},
  }))
}
const ids = (tab: string) => myIssuesFor(tab, getState().issues).map(one => one.id)

for (const [me, assigned, created] of [[OWNER, 'A-1', 'A-2'], [MEMBER, 'A-3', 'A-4']] as const) {
  test(`My issues shows the issues of ${me}`, () => {
    as(me)
    assert.deepEqual(ids('assigned'), [assigned])
    assert.deepEqual(ids('created'), [created])
    assert.deepEqual(ids('subscribed'), [assigned, created])
    assert.deepEqual(ids('activity'), [assigned, created])
  })
}

test('beside others My issues has no Subscribed, and nobody else’s bell brings an issue there', () => {
  const tabs = ['assigned', 'created', 'subscribed', 'activity'].map(id => ({ id }))
  for (const isShared of [false, true]) {
    as(MEMBER)
    update(s => ({ workspace: { ...s.workspace, isShared, role: 'Member' }, issues: [issue('A-1', { subscribed: true }), issue('A-2', { creator: MEMBER, subscribed: false })] }))
    assert.deepEqual(shownTabs(tabs).map(one => one.id), isShared ? ['assigned', 'created', 'activity'] : ['assigned', 'created', 'subscribed', 'activity'])
    assert.deepEqual(ids('activity'), isShared ? ['A-2'] : ['A-1', 'A-2'])
  }
})
