import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { HealthLabel, Issue, Milestone, Person, PriorityId, Project, ProjectStatus, Team, Update } from '../../../../shared/index.ts'

const hooks = registerHooks({
  load: (url, context, next) => (url.endsWith('/lib/mode.ts') ? { format: 'module', shortCircuit: true, source: 'export const remoteMode = () => true, shownHost = () => ""' } : next(url, context)),
})
const { getState, insert, startStore, update } = await import('../../lib/store.ts')
const { assemble } = await import('../../lib/remote/testing/records.ts')
const { newestFirst } = await import('../../lib/newest/newest.ts')
const { openUpdate, updateDetails } = await import('./activityDrafts.ts')
const { shortDate } = await import('./kit/dates.ts')
const { slug } = await import('./kit/lists.ts')
const { pctOf, projectsWithProgress } = await import('./projectProgress.ts')
const { describedBy, membersWith, milestonesAfter, projectChange, postUpdate, projectOf, setProject, tellUpdate, updateOf } = await import('./projectRules.ts')
hooks.deregister()

type Data = Record<string, unknown>
type AskedMilestone = { id?: string; name?: string; date?: string | null; done?: boolean; remove?: true }
type Asked = { name?: string; team?: string; summary?: string; body?: { text?: string }[]; status?: ProjectStatus; priority?: PriorityId; lead?: string | null; members?: string[]; start?: string | null; target?: string | null; labels?: string[]; milestones?: AskedMilestone[] }
type Table = {
  now: string; people: Pick<Person, 'id' | 'name' | 'first'>[]; teams: Pick<Team, 'id' | 'name'>[]; usual: Data; before: Partial<Project>; createdLine: string; updatedLine: string
  created: { name: string; asked: Asked & { name: string; team: string }; record: Data }[]
  changed: { name: string; before?: Data; asked: Asked; record?: Data; milestones?: Record<string, Data>; lines: string[] }[]
  updated: { name: string; before?: Data; issues?: string[]; asked: { lines: string[]; health?: HealthLabel }; record: Data }[]
  ids: { name: string; project: string; taken: string[]; next: string }[]
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const table = JSON.parse(read('../../../../server/src/modules/workspace/projectRules.json')) as Table
const labelled = <Id extends string>(path: string) => [...read(path).matchAll(/\{ id: '(\w+)', label: '([^']+)'/g)].map(([, id, label]) => ({ id: id as Id, label: label! }))
const STATUSES = labelled<ProjectStatus>('./common.tsx')
const PRIORITIES = labelled<PriorityId>('../../design-system/components/data-display/Priority/Priority.tsx')
const ME = 'mv'
const WHO = 'Ana'
const theOne = <T extends { id: string }>(all: readonly T[], id: string): T => all.find(one => one.id === id) ?? assert.fail(id)
const dayIn = (day: string | null | undefined) => (day ? shortDate(day) : '')

function openPage(t: { mock: typeof test.mock }, before?: Data, issues: readonly string[] = []) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(table.now) })
  startStore([])
  const [first] = getState().people
  update(s => ({
    session: { ...s.session, me: ME },
    people: table.people.map(person => ({ ...first!, ...person })),
    projects: before ? [{ ...table.usual, ...before, id: 'plan', activity: [] } as unknown as Project] : [],
    issues: issues.map((status, n) => ({ id: `ISS-${n}`, project: 'plan', status }) as Issue),
    updates: [],
  }))
}

const project = () => theOne(getState().projects, 'plan')
const isKnown = (id: string) => !!table.before.milestones?.some(milestone => milestone.id === id)
const without = ({ id: _id, activity: _activity, ...record }: Project) => ({ ...record, milestones: record.milestones?.map(one => ({ ...one, id: isKnown(one.id) ? one.id : 'new' })) })
const linesOf = ({ activity = [] }: Project) => activity.map(({ id: _id, ...line }) => line)
const lineOf = (text: string) => ({ who: ME, text, time: table.now })

const milestonesAsked = (stored: Milestone[], asked: AskedMilestone[]): Milestone[] => asked.reduce((all, { id, name = '', date, done, remove }) => {
  if (!id) return milestonesAfter.adding(all, name, dayIn(date))
  if (remove) return milestonesAfter.removing(all, id)
  const marked = done === undefined || done === theOne(all, id).done ? all : milestonesAfter.toggling(all, id)
  return date === undefined ? marked : milestonesAfter.dating(marked, id, dayIn(date))
}, stored)

for (const { name, asked, record } of table.created) {
  test(`the page makes the project of the shared table: ${name}`, t => {
    openPage(t)
    const { status = 'backlog', priority = 'none', lead = null, members = [], labels = [], milestones = [] } = asked
    insert('projects', projectOf({
      name: asked.name, team: asked.team, status, priority, lead, members, labels, start: dayIn(asked.start), target: dayIn(asked.target), initiative: null, color: null, resources: [],
      summary: asked.summary ?? '', description: describedBy(asked.body ?? []).description, milestones: milestonesAsked([], milestones),
    }, { id: 'plan', me: ME, first: WHO }))
    assert.deepEqual(without(project()), { ...table.usual, ...record })
    assert.deepEqual(linesOf(project()), [lineOf(table.createdLine)])
  })
}

function changePage({ name, summary, body, status, priority, lead, members, start, target, team, labels, milestones }: Asked) {
  const set = ([changes, note]: readonly [Partial<Project>, string?]) => setProject('plan', changes, note)
  if (name) set(projectChange.name(name))
  if (summary) set(projectChange.summary(summary))
  if (body) set([describedBy(body)])
  if (status) set(projectChange.status(WHO, theOne(STATUSES, status)))
  if (priority) set(projectChange.priority(WHO, theOne(PRIORITIES, priority)))
  if (lead) set(projectChange.lead(WHO, theOne(getState().people, lead), project().members ?? []))
  if (lead === null) set(projectChange.noLead(WHO))
  const wanted = members && membersWith(project().lead, members)
  for (const { id } of wanted ? table.people : []) if (wanted?.includes(id) !== project().members?.includes(id)) set(projectChange.member(id, project().members ?? []))
  if (start !== undefined) set(projectChange.start(WHO, dayIn(start)))
  if (target !== undefined) set(projectChange.target(WHO, dayIn(target)))
  if (team) set(projectChange.team(WHO, theOne(table.teams, team)))
  for (const id of labels ? new Set([...project().labels ?? [], ...labels]) : []) if (labels?.includes(id) !== project().labels?.includes(id)) set(projectChange.label({ id }, project().labels ?? []))
  if (milestones) set([{ milestones: milestonesAsked(project().milestones ?? [], milestones) }])
}

for (const { name, before, asked, record, milestones, lines } of table.changed) {
  test(`the page changes the project of the shared table: ${name}`, t => {
    const stored = { ...table.before, ...before }
    openPage(t, stored)
    changePage(asked)
    const changed = milestones && Object.entries(milestones).map(([id, change]) => ({ ...table.before.milestones?.find(one => one.id === id), id, ...change }))
    assert.deepEqual(without(project()), { ...table.usual, ...stored, ...record, ...(changed && { milestones: changed }) })
    assert.deepEqual(linesOf(project()), lines.map(lineOf))
  })
}

for (const { name, before, issues, asked, record } of table.updated) {
  test(`the page posts the update of the shared table: ${name}`, t => {
    openPage(t, { ...table.before, ...before }, issues)
    const { form } = openUpdate('', undefined)
    const { health, author } = updateDetails({ ...form, ...(asked.health && { health: asked.health }) }, project().health, ME)
    const [counted] = projectsWithProgress(getState().projects, getState().issues)
    const posted = updateOf({ kind: 'project', target: 'plan', author, health, lines: asked.lines.map(text => ({ text })), links: form.links, pct: pctOf(counted?.counts) })
    assert.ok(posted)
    tellUpdate(posted, health, WHO)
    const { id: _id, ...shown } = posted
    assert.deepEqual(shown, { kind: 'project', target: 'plan', who: ME, date: table.now, style: 'bullets', links: [], ...record })
    assert.equal(project().health, record['health'])
    assert.deepEqual(linesOf(project()), [lineOf(table.updatedLine)])
  })
}

test('an update that came from elsewhere, so that the page never put it in its order, is the latest', () => {
  const posted = (id: string, date: string) => ({ collection: 'updates', id, data: { id, kind: 'project', target: 'plan', date } })
  const entries = [{ collection: 'storeOrder', id: 'updates', data: { ids: ['u-2', 'u-1'] } }, posted('u-1', '2026-12-01T10:00:00.000Z'), posted('u-2', '2026-12-02T10:00:00.000Z'), posted('by-agent', '2026-12-03T10:00:00.000Z')]
  assert.deepEqual(newestFirst(assemble('updates', entries, []) as Update[]).map(({ id }) => id), ['by-agent', 'u-2', 'u-1'])
})

test('posting a project update leaves the project to the server, which writes its health and its line', t => {
  openPage(t, table.before)
  const before = project()
  const posted = updateOf({ kind: 'project', target: 'plan', author: ME, health: 'At risk', lines: [{ text: 'Late' }], links: [], pct: null })
  assert.ok(posted)
  postUpdate(posted, 'At risk', WHO)
  assert.deepEqual([getState().updates, project()], [[posted], before])
})

test('posting an initiative update writes its health and its line', t => {
  openPage(t)
  insert('initiatives', { id: 'half', name: 'First half', health: 'On track', owner: ME, target: '', progress: 0, status: 'active', projects: [] })
  const posted = updateOf({ kind: 'initiative', target: 'half', author: ME, health: 'At risk', lines: [{ text: 'Late' }], links: [], pct: null })
  assert.ok(posted)
  postUpdate(posted, 'At risk', WHO)
  const now = theOne(getState().initiatives, 'half')
  assert.deepEqual([now.health, now.activity?.[0]?.text], ['At risk', 'Ana posted an initiative update'])
})

test('the page posts no update without a word in it', () => {
  assert.equal(updateOf({ kind: 'project', target: 'plan', author: ME, health: 'On track', lines: [{ text: ' ' }], links: [], pct: 0 }), null)
})

for (const { name, project: called, taken, next } of table.ids) {
  test(`the page gives the id of the shared table: ${name}`, () => assert.equal(slug(called, taken), next))
}
