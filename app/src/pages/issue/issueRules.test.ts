import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Issue, Project, Team } from '../../../../shared/index.ts'

const hooks = registerHooks({
  load: (url, context, next) => (url.endsWith('/lib/mode.ts') ? { format: 'module', shortCircuit: true, source: 'export const remoteMode = () => true, shownHost = () => ""' } : next(url, context)),
})
const { getState, insert, startStore, update } = await import('../../lib/store.ts')
const { issueIdSource } = await import('../../lib/issueFields.ts')
const { assemble } = await import('../../lib/remote/testing/records.ts')
const { issueDefaults, subIssueDefaults } = await import('./creation.ts')
const { createdLine, inTeam, issueOf, startForm } = await import('./issueDrafts.ts')
hooks.deregister()

type Data = Record<string, unknown>
type Asked = Pick<Issue, 'title'> & Partial<Pick<Issue, 'description' | 'team' | 'project' | 'parent' | 'status' | 'priority' | 'assignee' | 'labels' | 'due'>>
type Row = { name: string; asked: Asked; record: Data; shared?: true; me?: string; opened?: Parameters<typeof issueDefaults>[1] }
type Table = {
  now: string; line: string; usual: Data; created: Row[]
  places: { teams: (Team & { members: string[] })[]; projects: Project[]; issues: Issue[] }
  teams: { name: string; teams: string[]; team?: string }[]
  numbers: { name: string; live?: string[]; deleted?: string[]; inQuestion?: string[]; next: string }[]
}

const table = JSON.parse(readFileSync(new URL('../../../../server/src/modules/workspace/issueRules.json', import.meta.url), 'utf8')) as Table
const { places } = table
const OWNER = 'mv'
const MEMBER = 'acct_00000000000000000000000002'

function openPage({ me = OWNER, shared = false, teams = places.teams }: { me?: string; shared?: boolean | undefined; teams?: Table['places']['teams'] }) {
  startStore([])
  const [first] = getState().people
  const seen = teams.map(team => ({ ...team, joined: team.members.includes(me) }))
  const entries = seen.map(data => ({ collection: 'teams', id: data.id, data })).toSorted((one, other) => (one.id < other.id ? -1 : 1))
  const order = me === OWNER ? [{ collection: 'storeOrder', id: 'teams', data: { ids: teams.map(({ id }) => id) } }] : []
  update(s => ({
    session: { ...s.session, me },
    workspace: { ...s.workspace, isShared: shared, role: me === OWNER ? 'Owner' : 'Member' },
    people: (shared ? [OWNER, MEMBER] : [OWNER]).map(id => ({ ...first!, id })),
    teams: assemble('teams', [...order, ...entries], undefined) as Team[],
    projects: places.projects,
    issues: places.issues,
  }))
}

function filled({ asked, opened }: Row) {
  const above = places.issues.find(({ id }) => id === asked.parent)
  const defaults = issueDefaults(getState(), opened ?? { path: '/', query: {} }, above ? subIssueDefaults(above) : {})
  assert.ok(defaults.team)
  const { form } = startForm(undefined, { ...defaults, team: defaults.team }, {})
  if (opened) return { ...form, title: asked.title }
  const { title, description = '', team, project, status, priority, assignee, labels, due } = asked
  let now = team ? inTeam(form, team, places.projects) : form
  const itsTeam = places.projects.find(({ id }) => id === project)?.team
  if (itsTeam && itsTeam !== now.team) now = inTeam(now, itsTeam, places.projects)
  return {
    ...now, title, description, ...(project !== undefined && { project }), ...(status && { status }), ...(priority && { priority }),
    ...(assignee !== undefined && { assignee }), ...(labels && { labels }), ...(due && { due }),
  }
}

for (const row of table.created) {
  test(`the page makes the issue of the shared table: ${row.name}`, t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(table.now) })
    openPage(row)
    const creator = getState().session.me
    insert('issues', issueOf(filled(row), { id: 'NEW-1', creator, files: [] }), true)
    const expected = Object.fromEntries(Object.entries({ id: 'NEW-1', ...table.usual, ...row.record }).filter(([field, value]) => field !== 'subscribed' || value !== null))
    assert.deepEqual(getState().issues[0], expected)
    assert.deepEqual(createdLine('NEW-1', creator), { issue: 'NEW-1', kind: 'event', who: creator, text: table.line })
  })
}

for (const { name, teams, team } of table.teams) {
  test(`the page finds the team of the shared table: ${name}`, () => {
    openPage({ teams: places.teams.filter(({ id }) => teams.includes(id)) })
    assert.equal(issueDefaults(getState(), { path: '/', query: {} }).team, team)
  })
}

for (const { name, live = [], deleted = [], inQuestion = [], next } of table.numbers) {
  test(`the page gives the number of the shared table: ${name}`, () => {
    const askedChanges = inQuestion.map(record => ({ collection: 'issues', record }))
    assert.equal(issueIdSource({ issues: live.map(id => ({ id })), teams: places.teams, retiredIssues: deleted, askedChanges })('crew'), next)
  })
}
