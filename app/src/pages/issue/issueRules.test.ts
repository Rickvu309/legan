import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import type { Issue, Label, Person, Project, Team } from '../../../../shared/index.ts'

const listIn = (file: string, name: string) => {
  const source = readFileSync(new URL(`../../design-system/components/data-display/${file}`, import.meta.url), 'utf8')
  const list = new RegExp(`^export const ${name} = \\[$[^]*?^\\] as const$`, 'm').exec(source)?.[0]
  assert.ok(list, name)
  return stripTypeScriptTypes(list)
}
const design = `${listIn('Status/Status.tsx', 'STATUSES')}\n${listIn('Priority/Priority.tsx', 'PRIORITIES')}\nexport const LABEL_COLORS = [], toast = () => {}`
const hooks = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/lib/mode.ts')) return { format: 'module', shortCircuit: true, source: 'export const remoteMode = () => true, shownHost = () => ""' }
    if (url.endsWith('/design-system/index.ts')) return { format: 'module', shortCircuit: true, source: design }
    return next(url, context)
  },
})
const { getState, insert, startStore, update } = await import('../../lib/store.ts')
const { issueIdSource } = await import('../../lib/issueFields.ts')
const { assemble } = await import('../../lib/remote/testing/records.ts')
const { issueDefaults, subIssueDefaults } = await import('./creation.ts')
const { createdLine, inTeam, issueOf, startForm } = await import('./issueDrafts.ts')
const { saveDescription, saveTitle, setAssignee, setDue, setPriority, setProject, setStatus, toggleLabel } = await import('./lib.ts')
hooks.deregister()

type Data = Record<string, unknown>
type Asked = Pick<Issue, 'title'> & Partial<Pick<Issue, 'description' | 'team' | 'project' | 'parent' | 'status' | 'priority' | 'assignee' | 'labels' | 'due'>>
type Row = { name: string; asked: Asked; record: Data; shared?: true; me?: string; opened?: Parameters<typeof issueDefaults>[1] }
type Presses = Partial<Pick<Issue, 'title' | 'description' | 'status' | 'priority' | 'assignee' | 'project' | 'due'>> & { labelsAdded?: string[]; labelsRemoved?: string[] }
type Changed = Pick<Row, 'name' | 'record' | 'shared' | 'me'> & { names?: 'First name'; was?: Partial<Issue>; below?: Partial<Issue>[]; asked: Presses; lines: Record<string, string[]> }
type Table = {
  now: string; line: string; usual: Data; created: Row[]; standing: Issue; changed: Changed[]
  places: { teams: (Team & { members: string[] })[]; projects: Project[]; issues: Issue[]; people: Partial<Person>[]; labels: Label[] }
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
    people: places.people.filter(({ id }) => shared || id === OWNER).map(person => ({ ...first!, ...person })),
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

function press({ id }: Issue, { title, description, status, priority, assignee, labelsAdded = [], labelsRemoved = [], project, due }: Presses) {
  const now = () => getState().issues.find(issue => issue.id === id)!
  if (title !== undefined) saveTitle(now(), title)
  if (description !== undefined) saveDescription(now(), description)
  if (status !== undefined) setStatus([id], status)
  if (priority !== undefined) setPriority([id], priority)
  if (assignee !== undefined) setAssignee([id], assignee)
  for (const label of [...labelsAdded, ...labelsRemoved]) toggleLabel([id], label)
  if (project !== undefined) setProject([id], project)
  if (due !== undefined) setDue([id], due)
}

for (const { name, was = {}, below = [], asked, record, lines, me, shared, names } of table.changed) {
  test(`the page changes the issue of the shared table: ${name}`, t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(table.now) })
    openPage({ ...(me && { me }), shared })
    const before = [{ ...table.standing, ...was }, ...below.map(one => ({ ...table.standing, ...one }))]
    update(s => ({ issues: before, activity: {}, labels: places.labels, settings: { preferences: { names: names ?? 'Full name' } } as typeof s.settings }))
    press(before[0]!, asked)
    for (const [at, issue] of before.entries()) {
      const { finishedAt, ...now } = getState().issues.find(({ id }) => id === issue.id)!
      const { finishedAt: finishedBefore, ...expected } = { ...issue, ...(at ? lines[issue.id] && { status: 'done' } : record) }
      assert.deepEqual(now, expected, issue.id)
      assert.equal(finishedAt ?? null, ['done', 'canceled'].includes(expected.status) ? finishedBefore ?? null : null, issue.id)
      const entries = getState().activity[issue.id] ?? []
      assert.deepEqual(entries.map(({ text }) => text), lines[issue.id] ?? [], issue.id)
      for (const { kind, who } of entries) assert.deepEqual([kind, who], ['event', me ?? OWNER])
    }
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

test('PROBE what the page stores beside the record and the text', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(table.now) })
  openPage({})
  update(() => ({ issues: [table.standing], activity: {}, auditLog: [], labels: places.labels }))
  press(table.standing, { status: 'done' })
  press(table.standing, { due: '2026-07-01' })
  press(table.standing, { due: '2026-07-01' })
  process.stdout.write(`PROBE page ${JSON.stringify({ audit: getState().auditLog, activity: getState().activity['CREW-7'] })}\n`)
  assert.equal(getState().auditLog.length, 0)
})
