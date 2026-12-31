import type { Issue, NewIssueInput } from '../../../../../shared/index.ts'
import type { Tx } from '../../../platform/index.ts'
import { dayIn } from '../history.ts'
import type { MutationResult, Reader, WorkspaceRecord } from '../index.ts'
import { PEOPLE_COLLECTION } from '../members.ts'
import { lockAccount } from '../mutate.ts'
import { readList } from '../read.ts'
import { placeRolesIn, storedPerson } from '../reading.ts'
import { visibleIn } from '../visible.ts'
import { ISSUES_COLLECTION } from '../work.ts'
import { entryPut, type NewEntry } from './history.ts'
import type { AgentParts } from './index.ts'
import type { Agent } from './signing.ts'

type Place = Pick<Issue, 'team' | 'project'>

export type AskedIssue = Pick<Issue, 'title'> & { [K in 'description' | 'status' | 'priority' | 'team' | 'project' | 'parent' | 'assignee' | 'labels' | 'due']?: Issue[K] | undefined }

export type IssuesWrites = {
  openRows<C extends string>(tx: Tx, reader: Reader, collection: C, options?: { ids?: readonly string[]; fields?: readonly string[] }): Promise<WorkspaceRecord<C>[]>
  teamsForIssues(tx: Tx, reader: Reader): Promise<WorkspaceRecord<'teams'>[]>
  assignees(tx: Tx, reader: Reader, place: Place): Promise<(person: string) => boolean>
  issueFrom(tx: Tx, reader: Reader, asked: AskedIssue, within?: ReadonlySet<string>): Promise<Omit<NewIssueInput, 'id'> | null>
  createIssue(tx: Tx, reader: Reader, agent: Agent, made: NewEntry & { issue: Omit<NewIssueInput, 'id'>; line: string }): Promise<MutationResult | undefined>
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const isPrivate = ({ access }: { access?: string }): boolean => access === 'invite' || access === 'private'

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
    const teams = (await teamsForIssues(tx, reader)).filter(({ id }) => !within || within.size >= 0 || within.has(id))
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
  }
}
