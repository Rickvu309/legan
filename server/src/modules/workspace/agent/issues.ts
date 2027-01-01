import type { Issue, NewIssueInput } from '../../../../../shared/index.ts'
import type { Tx } from '../../../platform/index.ts'
import { dayIn } from '../history.ts'
import type { Mutation, MutationResult, Reader, WorkspaceRecord } from '../index.ts'
import { statusLabels } from '../itemWrites.ts'
import { LIMITS } from '../limits.ts'
import { PEOPLE_COLLECTION } from '../members.ts'
import { lockAccount } from '../mutate.ts'
import { ownId } from '../own.ts'
import { readList } from '../read.ts'
import { placeRolesIn, storedPerson } from '../reading.ts'
import { visibleIn } from '../visible.ts'
import { ISSUES_COLLECTION, SETTINGS_RECORD } from '../work.ts'
import { entryPut, type NewEntry } from './history.ts'
import type { AgentParts } from './index.ts'
import type { Agent } from './signing.ts'

type Place = Pick<Issue, 'team' | 'project'>

export type AskedIssue = Pick<Issue, 'title'> & { [K in 'description' | 'status' | 'priority' | 'team' | 'project' | 'parent' | 'assignee' | 'labels' | 'due']?: Issue[K] | undefined }

export type AskedChange = { [K in 'title' | 'description' | 'status' | 'priority' | 'assignee' | 'project' | 'parent' | 'due']?: Issue[K] | undefined } & { labelsAdded?: readonly string[] | undefined; labelsRemoved?: readonly string[] | undefined }

export type IssueChange = { data: Partial<Issue>; lines: readonly string[]; replacesText: boolean }

export type IssuesWrites = {
  openRows<C extends string>(tx: Tx, reader: Reader, collection: C, options?: { ids?: readonly string[]; fields?: readonly string[] }): Promise<WorkspaceRecord<C>[]>
  teamsForIssues(tx: Tx, reader: Reader): Promise<WorkspaceRecord<'teams'>[]>
  assignees(tx: Tx, reader: Reader, place: Place): Promise<(person: string) => boolean>
  issueFrom(tx: Tx, reader: Reader, asked: AskedIssue, within?: ReadonlySet<string>): Promise<Omit<NewIssueInput, 'id'> | null>
  createIssue(tx: Tx, reader: Reader, agent: Agent, made: NewEntry & { issue: Omit<NewIssueInput, 'id'>; line: string }): Promise<MutationResult | undefined>
  heldIssue(tx: Tx, workspace: Reader['workspace'], id: string): Promise<WorkspaceRecord<'issues'> | null>
  issueChange(tx: Tx, reader: Reader, id: string, stored: Partial<Issue>, asked: AskedChange): Promise<IssueChange>
  isAtOrUnder(tx: Tx, workspace: Reader['workspace'], id: string, above: string): Promise<boolean>
  openBelow(tx: Tx, reader: Reader, id: string, reach: (ids: readonly string[]) => Promise<ReadonlySet<string>>): Promise<{ finishes: readonly string[]; left: number }>
  changeIssue(tx: Tx, reader: Reader, agent: Agent, change: { key: string; id: string; change: IssueChange; finishes: readonly string[]; newLine: () => Promise<string> }): Promise<readonly (MutationResult | undefined)[]>
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const isPrivate = ({ access }: { access?: string }): boolean => access === 'invite' || access === 'private'

const DONE = 'done'
const CLOSED: readonly unknown[] = [DONE, 'canceled']
const STATUS_LABELS: ReadonlyMap<string, string> = new Map(statusLabels.map(label => [label.toLowerCase().replace(' ', '-'), label]))
const finishedLine = (id: string): string => `marked ${id} as Done`

const childrenIn = (rows: readonly WorkspaceRecord<'issues'>[]): ReadonlyMap<unknown, readonly string[]> =>
  new Map([...Map.groupBy(rows, ({ data }) => data?.parent)].map(([parent, children]) => [parent, children.map(({ id }) => id)]))

function reachedFrom(start: string, below: ReadonlyMap<unknown, readonly string[]>, goesOn: (id: string) => boolean): string[] {
  const reached = [start]
  const seen = new Set(reached)
  for (const id of reached) {
    for (const child of id === start || goesOn(id) ? below.get(id) ?? [] : []) {
      if (seen.has(child)) continue
      seen.add(child)
      reached.push(child)
    }
  }
  return reached.slice(1)
}

function dueFields(dueDate: string | null, today: string): Pick<NewIssueInput, 'due' | 'dueFull' | 'dueSort' | 'dueDate'> {
  if (!dueDate) return { due: null, dueFull: null, dueSort: null, dueDate: null }
  const [year = 0, month = 0, day = 0] = dueDate.split('-').map(Number)
  const due = `${MONTHS[month - 1]} ${day}${dueDate.slice(0, 4) === today.slice(0, 4) ? '' : `, ${year}`}`
  return { due, dueFull: due, dueSort: (year - 2027) * 372 + (month - 1) * 31 + day, dueDate }
}

export function issuesWrites(parts: AgentParts): IssuesWrites {
  const { records, people, platform: { clock } } = parts

  const openRows: IssuesWrites['openRows'] = async <C extends string>(tx: Tx, reader: Reader, collection: C, options = {}) =>
    (await visibleIn(tx, reader, people.membershipIn, await readList<string>(tx, reader.workspace, collection, options))) as WorkspaceRecord<C>[]

  const teamsForIssues: IssuesWrites['teamsForIssues'] = async (tx, reader) => {
    await lockAccount(tx, reader.workspace)
    const order = (await openRows<string>(tx, reader, 'storeOrder', { ids: ['teams'] }))[0]?.data?.['ids']
    const listed: readonly unknown[] = Array.isArray(order) ? order : []
    const rankOf = ({ id }: { id: string }) => (listed.includes(id) ? listed.indexOf(id) : listed.length)
    const teams = (await openRows(tx, reader, 'teams')).toSorted((one, other) => rankOf(one) - rankOf(other))
    return teams.filter(({ data }) => data && !data.archived && (!isPrivate(data) || (data.members && data.joined)))
  }

  async function todayIn(tx: Tx, { workspace }: Reader): Promise<string> {
    const settings = (await records().get(workspace, 'storeValues', 'settings', { tx }))?.data as { value?: { workspace?: { timeZone?: unknown } } } | null | undefined
    const now = clock.now()
    return dayIn(String(settings?.value?.workspace?.timeZone ?? ''))?.(now) ?? now.toISOString().slice(0, 10)
  }

  async function placeOf(tx: Tx, reader: Reader, { team, project, parent }: AskedIssue, within?: ReadonlySet<string>): Promise<{ team: string; project: string | null } | null> {
    const teams = (await teamsForIssues(tx, reader)).filter(({ id }) => !within || within.has(id))
    const above = parent ? (await openRows(tx, reader, ISSUES_COLLECTION, { ids: [parent] }))[0]?.data : null
    const wanted = (project === undefined ? above?.project : project) ?? null
    const teamOfWanted = wanted === null ? null : (await openRows(tx, reader, 'projects', { ids: [wanted] }))[0]?.data?.team
    const isOpen = teams.some(({ id }) => id === teamOfWanted)
    const preferred = [team, project && isOpen && teamOfWanted, above?.team, isOpen && teamOfWanted].filter(Boolean)
    const [place] = within
      ? preferred.flatMap(wished => teams.filter(({ id }) => id === wished))
      : [teams.find(({ id }) => id === preferred[0]) ?? teams.find(({ data }) => data?.joined) ?? teams[0]]
    return place ? { team: place.id, project: isOpen && (!team || teamOfWanted === place.id) ? wanted : null } : null
  }

  const rowOf = async (tx: Tx, workspace: Reader['workspace'], collection: string, id: string) => (await records().get<string>(workspace, collection, id, { tx }))?.data

  async function personName(tx: Tx, { workspace, person }: Reader, id: string): Promise<string> {
    const named = await rowOf(tx, workspace, PEOPLE_COLLECTION, id)
    const own = person === workspace ? SETTINGS_RECORD.id : ownId(SETTINGS_RECORD.id, person)
    const settings = (await readList<string>(tx, workspace, SETTINGS_RECORD.collection, { ids: [SETTINGS_RECORD.id], person })).find(row => row.id === own)?.data as { value?: { preferences?: { names?: unknown } } } | null | undefined
    return String((settings?.value?.preferences?.names === 'First name' && named?.['first']) || named?.['name'] || '')
  }

  return {
    openRows,
    teamsForIssues,
    async assignees(tx, { workspace }, place) {
      if (!(await people.isShared(tx, workspace))) return () => true
      const [roles, members] = [await placeRolesIn(tx, workspace), await people.membersIn(tx, workspace)]
      const readers = new Set(members.flatMap(({ person, role }) => (roles({ workspace, person }, role).answerFor(ISSUES_COLLECTION, place) === true ? [storedPerson(workspace, person)] : [])))
      return person => readers.has(person)
    },
    async issueFrom(tx, reader, asked, within) {
      const place = await placeOf(tx, reader, asked, within)
      if (!place) return null
      const me = storedPerson(reader.workspace, reader.person)
      const isAlone = (await records().list(reader.workspace, PEOPLE_COLLECTION, { fields: ['name'], tx })).every(({ id }) => id === me)
      const { title, description = '', status, priority, assignee, labels, due, parent } = asked
      return {
        ...place, title: title.trim(), description: description.trim(), status: status || 'backlog', priority: priority || 'none',
        assignee: assignee === undefined && isAlone ? me : assignee ?? null, creator: me, labels: [...new Set(labels)],
        ...dueFields(due ?? null, await todayIn(tx, reader)), parent: parent ?? null,
        ...(!(await people.isShared(tx, reader.workspace)) && { subscribed: true }), links: [], createdAt: clock.now().toISOString(),
      }
    },
    async createIssue(tx, reader, agent, { key, id, issue, line }) {
      const puts = [
        { mutationId: key, collection: ISSUES_COLLECTION, id, op: 'put' as const, baseRev: 0, data: { id, ...issue } },
        entryPut(parts, reader, { key: `${key}:line`, id: line }, { issue: id, kind: 'event', text: 'created the issue' }),
      ]
      return (await records().mutate<string>(reader, 'browser', puts, { tx, agent }))[0]
    },
    async heldIssue(tx, workspace, id) {
      await lockAccount(tx, workspace)
      return records().get(workspace, ISSUES_COLLECTION, id, { tx })
    },
    async issueChange(tx, reader, id, stored, { title, description, status, priority, assignee, labelsAdded = [], labelsRemoved = [], project, parent, due }) {
      const { workspace } = reader
      const data: Partial<Issue> = {}
      const lines: string[] = []
      const change = (fields: Partial<Issue>, ...said: readonly string[]) => {
        Object.assign(data, fields)
        lines.push(...said)
      }
      const nameOf = async (collection: string, record: string) => String((await rowOf(tx, workspace, collection, record))?.['name'] ?? '')
      if (title !== undefined && title.trim() !== stored.title) change({ title: title.trim() })
      const text = stored.description ?? ''
      if (description !== undefined && description !== text && description.trim() !== text) change({ description: description.trim() })
      if (status !== undefined && status !== stored.status) {
        change({ status }, status === DONE ? finishedLine(id) : `changed status to ${STATUS_LABELS.get(status) ?? status}`)
      }
      if (priority !== undefined && priority !== (stored.priority ?? 'none')) change({ priority }, priority === 'none' ? 'removed the priority' : `set priority to ${priority.charAt(0).toUpperCase()}${priority.slice(1)}`)
      if (assignee !== undefined && assignee !== (stored.assignee ?? null)) change({ assignee }, assignee ? `assigned ${id} to ${await personName(tx, reader, assignee)}` : 'removed the assignee')
      const labels = stored.labels ?? []
      const [added, removed] = [labelsAdded.filter(label => !labels.includes(label)), labelsRemoved.filter(label => labels.includes(label))]
      if (added.length || removed.length) {
        change({ labels: [...labels.filter(label => !removed.includes(label)), ...added] })
        for (const [word, changed] of [['added', added], ['removed', removed]] as const) for (const label of changed) lines.push(`${word} the label ${await nameOf('labels', label)}`)
      }
      if (project !== undefined && project !== (stored.project ?? null)) change({ project }, project ? `moved ${id} to ${await nameOf('projects', project)}` : `removed ${id} from its project`)
      if (due !== undefined && (due !== (stored.dueDate ?? null) || (!due && stored.due))) {
        const fields = dueFields(due, await todayIn(tx, reader))
        change(fields, fields.due ? `set the due date to ${fields.due}` : 'removed the due date')
      }
      if (parent !== undefined && parent !== (stored.parent ?? null)) change({ parent })
      return { data, lines, replacesText: data.title !== undefined || (data.description !== undefined && !!text.trim()) }
    },
    async isAtOrUnder(tx, workspace, id, above) {
      const parents = new Map((await readList(tx, workspace, ISSUES_COLLECTION, { fields: ['parent'] })).map(row => [row.id, row.data?.parent]))
      const seen = new Set<string>()
      let at: string | null | undefined = id
      while (at && !seen.has(at) && at !== above) {
        seen.add(at)
        at = parents.get(at)
      }
      return at === above
    },
    async openBelow(tx, reader, id, reach) {
      const rows = (await readList(tx, reader.workspace, ISSUES_COLLECTION, { fields: ['parent', 'status'] })).filter(({ data }) => data?.parent)
      const open = rows.filter(({ data }) => !CLOSED.includes(data?.status))
      const openChildren = childrenIn(open)
      const inReach = await reach(reachedFrom(id, openChildren, () => true))
      const finishes = reachedFrom(id, openChildren, one => inReach.has(one)).filter(one => inReach.has(one))
      const [areOpen, areFinished] = [new Set(open.map(one => one.id)), new Set(finishes)]
      const others = reachedFrom(id, openChildren, one => inReach.has(one)).filter(one => areOpen.has(one) && !areFinished.has(one))
      return { finishes, left: others.length ? (await records().openIssues(tx, reader, others)).size : 0 }
    },
    async changeIssue(tx, reader, agent, { key, id, change, finishes, newLine }) {
      const changes = [{ id, ...change }, ...finishes.map(child => ({ id: child, data: { status: DONE }, lines: [finishedLine(child)] }))]
      const patches = changes.map((one, at): Mutation => ({ mutationId: `${key}:${at}`, collection: ISSUES_COLLECTION, id: one.id, op: 'patch', data: one.data }))
      const entries: Mutation[] = []
      const now = clock.now().getTime()
      for (const { id: issue, lines } of changes) for (const [at, text] of lines.entries()) entries.push(entryPut(parts, reader, { key: `${key}:line:${entries.length}`, id: await newLine() }, { issue, kind: 'event', text, at: new Date(now + at).toISOString() }))
      const [all, results]: [Mutation[], MutationResult[]] = [[...patches, ...entries], []]
      for (let at = 0; at < all.length; at += LIMITS.mutationsPerBatch) results.push(...await records().mutate<string>(reader, 'browser', all.slice(at, at + LIMITS.mutationsPerBatch), { tx, agent }))
      return results.slice(0, patches.length)
    },
  }
}
