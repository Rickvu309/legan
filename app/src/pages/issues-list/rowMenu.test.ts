import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import type { Issue } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

type Item = { id?: string; disabled?: boolean; onSelect?: () => void; label?: string }
type Question = { title: string; body: string; confirm: string; onConfirm: () => Promise<unknown> }
type Toast = { text: string; action: string; onAction: () => void; undo: () => void }
const seen = { items: [] as Item[], busy: [] as string[], stopped: [] as string[], today: '', questions: [] as Question[], toasts: [] as Toast[], agrees: true }
Object.assign(globalThis, { rowMenuSeen: seen })

const PARTS = new URL('./Parts.tsx', import.meta.url).href
const MENUS = new URL('../issue/menus.tsx', import.meta.url).href
const CALENDAR = new URL('../../lib/today.ts', import.meta.url).href
const DATES = new URL('../../design-system/overlays/DatePicker/DatePicker.tsx', import.meta.url).href
const DATE_PARTS = ['Input', 'Icon', 'Button', 'IconButton', 'Popover']
const compiled = new Map(await Promise.all([PARTS, MENUS, DATES].map(async url => {
  const { code } = await transformWithOxc(readFileSync(new URL(url), 'utf8'), new URL(url).pathname, { jsx: { runtime: 'automatic', development: false } })
  return [url, code] as const
})))
const DESIGN_SYSTEM = `
  const seen = globalThis.rowMenuSeen
  const nothing = () => null
  export { formatDate, parseDate, parseDates, toDate } from '${DATES}'
  export { nothing as Avatar, nothing as Button, nothing as DatePopover, nothing as IssueRow, nothing as LeganLogo, nothing as PriorityIcon, nothing as StatusIcon, nothing as WorkSessionMark }
  export { nothing as copyWithToast, nothing as registerIcons }
  export const STATUSES = [{ id: 'todo', label: 'Todo' }, { id: 'done', label: 'Done' }], PRIORITIES = [{ id: 'none', label: 'No priority' }, { id: 'urgent', label: 'Urgent' }], LABEL_COLORS = []
  export const statusLabel = id => id === 'triage' ? 'Triage' : id
  export const Menu = ({ items }) => { seen.items = items; return null }
  export const toast = (text, options) => { seen.toasts.push({ text, ...options }) }
  export const confirmDialog = async question => {
    seen.questions.push(question)
    if (seen.agrees) await question.onConfirm()
    return seen.agrees
  }`
const SESSIONS = `
  const seen = globalThis.rowMenuSeen
  export const canStartWork = () => false
  export const undelegate = () => {}
  export const workOnIssue = id => seen.busy.includes(id) ? ['run'] : []
  export const stopIssueWork = async id => { seen.stopped.push(id) }`

registerHooks({
  load(url, context, nextLoad) {
    const source = url.endsWith('/design-system/index.ts') ? DESIGN_SYSTEM : url.endsWith('/assist/sessions.ts') ? SESSIONS : url.endsWith('.css') ? '' : compiled.get(url) ?? (DATE_PARTS.some(part => url.endsWith(`/${part}/${part}.tsx`) || url.endsWith(`/icons/${part}.tsx`)) ? `export const ${DATE_PARTS.join(' = () => null, ')} = () => null` : undefined)
    if (source !== undefined) return { format: 'module', shortCircuit: true, source }
    const loaded = nextLoad(url, context)
    if (url === CALENDAR) return { ...loaded, source: String(loaded.source).replace('demoDay: string = TODAY', 'demoDay: string = globalThis.rowMenuSeen.today || TODAY') }
    if (!url.endsWith('/lib/store.ts')) return loaded
    return { ...loaded, source: String(loaded.source).replace('useSyncExternalStore(subscribe, () => select(state))', 'useSyncExternalStore(subscribe, () => select(state), () => select(state))') }
  },
})
const { seed } = await import('../../data/seed.ts')
const { getState, update } = await import('../../lib/store.ts')
const { actions } = await import('../../shell/actions.ts')
const { RowMenu } = await import('./Parts.tsx')
const { acceptIssues, declineIssues } = await import('./triageActions.ts')
const { dueFields } = await import('../../lib/issueFields.ts')

const issue = (id: string): Issue => ({ id, team: 'fin', title: `Title of ${id}`, status: 'progress', priority: 'high', assignee: null, creator: null, labels: [], project: 'p' })
const OTHER_AREAS = { settings: { preferences: { names: 'Full name', weekStart: 'Monday' } }, runs: [], agentSessions: [], inbox: [], reviews: [], retiredIssues: [] } as unknown as Partial<AppState>
const listed = () => getState().issues.map(i => i.id).sort()
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

function choose(id: string, ids: string[]): string[] {
  const left: string[] = []
  const nothing = () => {}
  renderToStaticMarkup(createElement(RowMenu, { anchor: null, ids, favorite: false, onFavorite: nothing, openProp: nothing, onClose: nothing, onDeleted: () => left.push(...listed(), 'left') }))
  const item = seen.items.find(i => i.id === id)
  assert.ok(item?.onSelect, `${id} is in the menu`)
  item.onSelect()
  return left
}

beforeEach(() => {
  Object.assign(seen, { items: [], busy: [], stopped: [], today: '', questions: [], toasts: [], agrees: true })
  update({ ...seed(), ...OTHER_AREAS, issues: ['ISS-1', 'ISS-2', 'ISS-3'].map(issue) })
})

test('Delete in the row menu removes the chosen issues, tells the list after that, and Undo brings them back', () => {
  assert.deepEqual(choose('delete', ['ISS-1', 'ISS-2']), ['ISS-3', 'left'])
  assert.deepEqual(seen.questions, [])
  assert.deepEqual(seen.toasts.map(t => [t.text, t.action]), [['2 issues deleted', 'Undo']])
  seen.toasts[0]!.onAction()
  assert.deepEqual(listed(), ['ISS-1', 'ISS-2', 'ISS-3'])
})

test('Delete asks first when Legan works on the issue, and a yes stops the work and deletes the issue', async () => {
  seen.busy = ['ISS-1']
  const left = choose('delete', ['ISS-1'])
  assert.deepEqual(listed(), ['ISS-1', 'ISS-2', 'ISS-3'])
  await settled()
  assert.deepEqual(seen.questions.map(q => [q.title, q.confirm]), [['Delete ISS-1?', 'Stop and delete']])
  assert.deepEqual(seen.stopped, ['ISS-1'])
  assert.deepEqual(left, ['ISS-2', 'ISS-3', 'left'])
  assert.deepEqual(seen.toasts.map(t => t.text), ['ISS-1 deleted'])
})

test('Saying no to the question keeps the issue, the work and the selection', async () => {
  Object.assign(seen, { busy: ['ISS-1'], agrees: false })
  const left = choose('delete', ['ISS-1'])
  await settled()
  assert.equal(seen.questions.length, 1)
  assert.deepEqual([listed(), seen.stopped, left, seen.toasts], [['ISS-1', 'ISS-2', 'ISS-3'], [], [], []])
})

test('Make a copy opens a new issue with the fields and the status of the chosen one', t => {
  const opened: unknown[] = []
  const before = actions.newIssue
  t.after(() => { actions.newIssue = before })
  actions.newIssue = draft => { opened.push(draft) }
  choose('duplicate', ['ISS-2'])
  assert.deepEqual(opened, [{ team: 'fin', title: 'Title of ISS-2', description: '', priority: 'high', assignee: null, labels: [], project: 'p', parent: null, due: null, status: 'progress' }])
})

type Flyout = { submenu: Item[]; submenuProps: { emptyItem: (typed: string) => Item[] } }
function flyout(kind: 'status' | 'priority' | 'assignee' | 'labels' | 'project' | 'due', ids: string[]): Flyout {
  choose('fav', ids)
  return seen.items.find(i => i.id === kind) as unknown as Flyout
}

test('End of this week is the Friday of this week, also on that Friday, and is not offered on the weekend', () => {
  const endOfWeek = (today: string) => {
    seen.today = today
    const row = flyout('due', ['ISS-1']).submenu.find(i => i.label === 'End of this week')
    if (!row) return null
    row.onSelect!()
    return getState().issues[0]!.dueDate
  }
  assert.deepEqual(['2027-01-04', '2027-01-07', '2027-01-08'].map(endOfWeek), ['2027-01-08', '2027-01-08', '2027-01-08'])
  assert.deepEqual(['2027-01-09', '2027-01-10'].map(endOfWeek), [null, null])
})

test('a due date typed as numbers offers every reading that is a date, the day first', () => {
  const typed = (text: string) => flyout('due', ['ISS-1']).submenuProps.emptyItem(text)
  const labels = (text: string) => typed(text).map(i => i.label)
  assert.deepEqual(labels('05/01/2027'), ['Tue, Jan 5', 'Sat, May 1'])
  assert.deepEqual(labels('15/01/2027'), ['Fri, Jan 15'])
  assert.deepEqual(labels('01/15/2027'), ['Fri, Jan 15'])
  assert.deepEqual(labels('05/05/2027'), ['Wed, May 5'])
  assert.deepEqual(labels('31/02/2027'), ['No matching date'])
  assert.deepEqual(labels('999999999 days'), ['No matching date'])
  const days = [0, 1].map(n => {
    typed('05/01/2027')[n]!.onSelect!()
    return getState().issues[0]!.dueDate
  })
  assert.deepEqual(days, ['2027-01-05', '2027-05-01'])
})

const pickIn = (kind: 'status' | 'priority' | 'assignee' | 'labels' | 'project', label: string) => (ids: string[]) => flyout(kind, ids).submenu.find(i => i.label === label)!.onSelect!()
const setDue = (ids: string[]) => flyout('due', ids).submenuProps.emptyItem('2027-02-05')[0]!.onSelect!()
const facts = () => getState().issues.map(i => [i.id, i.status, i.priority, i.assignee ?? null, i.labels, i.project ?? null, i.due ?? null, i.dueDate ?? null])
const undo = () => { seen.toasts.at(-1)!.onAction() }

function mixed(): void {
  update({
    labels: [{ id: 'red', name: 'Red', color: '#f00' }, { id: 'blue', name: 'Blue', color: '#00f' }], projects: [{ id: 'p', name: 'Audit', team: 'fin' }, { id: 'q', name: 'Tax', team: 'fin' }] as AppState['projects'],
    people: [{ id: 'an', name: 'An' }, { id: 'binh', name: 'Binh' }] as AppState['people'],
    issues: [
      { ...issue('ISS-1'), status: 'todo', priority: 'low', assignee: 'an', labels: ['red', 'blue'], project: 'p', ...dueFields('2027-01-20') },
      { ...issue('ISS-2'), status: 'in-review', priority: 'none', labels: ['blue'], project: null, ...dueFields(null) },
      { ...issue('ISS-3'), status: 'backlog' },
    ],
  })
}

const CHANGES: Record<string, (ids: string[]) => void> = {
  status: pickIn('status', 'Done'), priority: pickIn('priority', 'Urgent'), assignee: pickIn('assignee', 'Binh'), label: pickIn('labels', 'Red'), project: pickIn('project', 'Tax'), 'due date': setDue,
}
for (const [field, change] of Object.entries(CHANGES)) test(`a new ${field} for several issues says how many changed, and Undo gives each issue its own back`, () => {
  mixed()
  if (field === 'label') update(s => ({ issues: s.issues.map(i => i.id === 'ISS-3' ? { ...i, labels: ['blue'] } : i) }))
  const ids = field === 'label' ? ['ISS-2', 'ISS-3'] : ['ISS-1', 'ISS-2']
  const before = facts()
  change(ids)
  assert.notDeepEqual(facts(), before)
  assert.deepEqual(seen.toasts.map(t => [t.text, t.action]), [['2 issues changed', 'Undo']])
  undo()
  assert.deepEqual(facts(), before)
  assert.equal(seen.toasts.length, 1)
})

test('Undo gives a label back in its former place', () => {
  mixed()
  const before = facts()
  update(s => ({ issues: s.issues.map(i => i.id === 'ISS-2' ? { ...i, labels: ['red', 'blue'] } : i) }))
  CHANGES['label']!(['ISS-1', 'ISS-2'])
  undo()
  assert.deepEqual(facts()[0], before[0])
})

test('a change of one issue shows no message, and only issues that changed are counted', () => {
  mixed()
  for (const change of Object.values(CHANGES)) change(['ISS-1'])
  assert.deepEqual(seen.toasts, [])
  for (const change of Object.values(CHANGES)) change(['ISS-1'])
  assert.deepEqual(seen.toasts, [])
  CHANGES['status']!(['ISS-1', 'ISS-2'])
  assert.deepEqual(seen.toasts, [])
})

test('Undo also gives back the status of the sub-issues that were marked Done with their parent', () => {
  mixed()
  update(s => ({ issues: s.issues.map(i => i.id === 'ISS-1' ? i : { ...i, parent: 'ISS-1' }) }))
  const before = facts()
  CHANGES['status']!(['ISS-1'])
  assert.deepEqual(getState().issues.map(i => i.status), ['done', 'done', 'done'])
  assert.deepEqual(seen.toasts.map(t => t.text), ['3 issues changed'])
  undo()
  assert.deepEqual(facts(), before)
})

test('Undo leaves alone what somebody changed since', () => {
  const since: Record<string, Partial<Issue>> = { status: { status: 'canceled' }, priority: { priority: 'high' }, assignee: { assignee: 'an' }, label: { labels: ['blue'] }, project: { project: 'p' }, 'due date': dueFields('2027-03-01') }
  for (const [field, change] of Object.entries(CHANGES)) {
    mixed()
    change(['ISS-2', 'ISS-3'])
    update(s => ({ issues: s.issues.map(i => i.id === 'ISS-2' ? { ...i, title: 'New title', ...since[field] } : i) }))
    const [, theirs] = facts()
    undo()
    assert.deepEqual(facts()[1], theirs, field)
    assert.equal(getState().issues[1]!.title, 'New title')
    assert.deepEqual(facts()[2], ['ISS-3', 'backlog', 'high', null, [], 'p', null, null], field)
  }
})

const LEAVE: [string, (ids: string[]) => void, string[]][] = [
  ['Accept', ids => { acceptIssues(ids) }, ['ISS-1 accepted', '2 issues accepted']], ['Decline', ids => { declineIssues(ids, 'Twice') }, ['ISS-1 declined', '2 issues declined']],
]
for (const [name, leave, words] of LEAVE) test(`Undo after ${name} puts the requests back in Triage, but not one that somebody moved since`, () => {
  const waiting = () => update(s => ({ issues: s.issues.map(i => ({ ...i, status: 'triage' })) }))
  const last = () => seen.toasts.at(-1)!
  waiting()
  const untimed = () => getState().issues.map(({ changedAt: _changedAt, finishedAt: _finishedAt, ...i }) => i)
  const before = untimed()
  leave(['ISS-1'])
  assert.equal(last().text, words[0])
  last().undo()
  assert.deepEqual(untimed(), before)
  leave(['ISS-1', 'ISS-2'])
  assert.equal(last().text, words[1])
  update(s => ({ issues: s.issues.map(i => i.id === 'ISS-2' ? { ...i, status: 'progress' } : i) }))
  last().undo()
  assert.deepEqual(getState().issues.map(i => i.status), ['triage', 'progress', 'triage'])
  assert.deepEqual(getState().activity['ISS-1']!.at(-1)!.text, 'changed status to Triage')
})
