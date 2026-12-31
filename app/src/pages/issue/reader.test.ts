import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'

const design = `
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
const { setAssignee, toggleLabel, createProject, isSubscribed, personName } = await import('./lib.ts')
const { issueDefaults } = await import('./creation.ts')
hooks.deregister()

const issue = (id: string): Issue => ({ id, team: null, title: id, status: 'todo', priority: 'none', creator: null, assignee: null, labels: [] })
const OWNER = 'mv'
const MEMBER = 'acct_1'

function as(me: string) {
  startStore([{ data: { settings: { preferences: {} } } } as unknown as Parameters<typeof startStore>[0][number]])
  const [first] = getState().people
  update(s => ({
    session: { ...s.session, me },
    people: [OWNER, MEMBER].map(id => ({ ...first!, id, name: id === OWNER ? 'Ana Ruiz' : 'Linh Tran', first: id === OWNER ? 'Ana' : 'Linh' })),
    issues: [issue('A-5')],
    activity: {},
  }))
}

for (const me of [OWNER, MEMBER]) {
  test(`what ${me} does carries their id`, () => {
    as(me)
    setAssignee(['A-5'], getState().session.me)
    toggleLabel(['A-5'], 'email')
    assert.equal(getState().issues.find(one => one.id === 'A-5')?.assignee, me)
    assert.deepEqual(getState().activity['A-5']?.map(line => line.who), [me, me])
    assert.equal(isSubscribed(getState().issues[0]!), true)
    assert.equal(personName(me), me === OWNER ? 'Ana Ruiz' : 'Linh Tran')
    assert.equal(issueDefaults(getState(), { path: '/issues', query: {} } as Parameters<typeof issueDefaults>[1]).assignee, me)
    const id = createProject('Spring', 'eng')
    const project = getState().projects.find(one => one.id === id)
    assert.deepEqual([project?.lead, project?.creator], [me, me])
  })
}
