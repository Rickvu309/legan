import { randomUUID } from 'node:crypto'
import type { ActivityNote, HealthLabel, Milestone, PriorityId, Project, ProjectStatus, Update } from '../../../../../shared/index.ts'
import type { AccountId, Tx } from '../../../platform/index.ts'
import { countedAs } from '../countedAs.ts'
import type { Mutation, MutationResult, Reader, WorkspaceRecord } from '../index.ts'
import { lockAccount } from '../mutate.ts'
import { storedPerson } from '../reading.ts'
import type { AgentParts } from './index.ts'
import type { Agent } from './signing.ts'

type Described = Pick<Project, 'description' | 'descriptionBody'>
type Person = { id: string; first: string }
type NewProject = Omit<Project, 'id'>

type AskedMilestone = { id?: string | undefined; name?: string | undefined; date?: string | null | undefined; done?: boolean | undefined; remove?: boolean | undefined }

export type AskedProject = {
  name?: string | undefined; summary?: string | undefined; body?: readonly unknown[] | undefined; status?: ProjectStatus | undefined; priority?: PriorityId | undefined
  lead?: Person | null | undefined; members?: readonly string[] | undefined; start?: string | null | undefined; target?: string | null | undefined
  team?: { id: string; name: string } | undefined; labels?: readonly string[] | undefined; milestones?: readonly AskedMilestone[] | undefined
}

export type ProjectChange = { data: Partial<Project>; lines: readonly string[] }

type NewLines = { id: string; lines: readonly string[]; health?: HealthLabel | undefined }

export type ProjectsWrites = {
  nextProjectId(tx: Tx, workspace: AccountId, name: string): Promise<string>
  firstNames(tx: Tx, reader: Reader, ids: readonly string[]): Promise<ReadonlyMap<string, string>>
  dayOf(text: string | undefined): string
  endsEarly(project: Pick<Project, 'start' | 'target'> | null, asked: Pick<AskedProject, 'start' | 'target'>): boolean
  projectFrom(reader: Reader, by: string, asked: AskedProject & { name: string; team: { id: string; name: string } }): NewProject
  projectChange(by: string, project: Project, asked: AskedProject): ProjectChange
  updateFrom(tx: Tx, reader: Reader, project: Project, asked: NewLines): Promise<Update>
  takesUpdates(tx: Tx, reader: Reader): Promise<boolean>
  createProject(tx: Tx, reader: Reader, agent: Agent, made: { key: string; id: string; project: NewProject }): Promise<MutationResult | undefined>
  changeProject(tx: Tx, reader: Reader, agent: Agent, changed: { key: string; stored: WorkspaceRecord<'projects'> & { data: Project }; by: string; change: ProjectChange; update?: Update | undefined }): Promise<readonly MutationResult[]>
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const STATUS_WORDS: Record<ProjectStatus, string> = { backlog: 'Backlog', planned: 'Planned', active: 'In Progress', completed: 'Completed', canceled: 'Canceled' }
const PRIORITY_WORDS: Record<PriorityId, string> = { none: 'No priority', urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' }
const ID_CHARS = 100
const NO_COUNTS = { done: 0, active: 0, todo: 0 }

const usualYear = (month: number): number => (month === 12 ? 2026 : 2027)

function shortDay(day: string | null): string {
  if (!day) return ''
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number)
  return `${MONTHS[month - 1]} ${date}${year === usualYear(month) ? '' : `, ${year}`}`
}

function dayOf(text: string | undefined): string {
  const said = (text ?? '').trim()
  const whole = /^\d{4}-\d{2}-\d{2}/.exec(said)
  if (whole) return whole[0]
  const [, name = '', date = '', year] = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4})\b)?/.exec(said) ?? []
  const month = MONTHS.indexOf(name) + 1
  return month ? `${year ?? usualYear(month)}-${String(month).padStart(2, '0')}-${date.padStart(2, '0')}` : ''
}

function projectSlug(name: string): string {
  const words = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return words.slice(0, ID_CHARS).replace(/-$/, '') || 'item'
}

export const milestoneNames = (milestones: unknown): Readonly<Record<string, unknown>> =>
  Object.fromEntries((Array.isArray(milestones) ? milestones as readonly Milestone[] : []).map(item => [`milestone ${item?.id}`, item?.name]))

const leadFirst = (lead: string | null, members: readonly string[]): string[] => (lead ? [...new Set([lead, ...members])] : [...members])

function chosen(stored: readonly string[], asked: readonly string[]): string[] {
  const wanted = new Set(asked)
  return [...new Set([...stored.filter(id => wanted.has(id)), ...wanted])]
}

function describedBy(blocks: readonly unknown[]): Described {
  const texts = blocks.map(block => (typeof block === 'object' && block !== null && 'text' in block && typeof block.text === 'string' ? block.text : ''))
  return { descriptionBody: [...blocks], description: texts.filter(Boolean).join('\n') }
}

function milestonesAfter(stored: readonly Milestone[], asked: readonly AskedMilestone[], newId: () => string): Milestone[] {
  const changes = new Map(asked.flatMap(one => (one.id === undefined ? [] : [[one.id, one] as const])))
  const kept = stored.flatMap(milestone => {
    const change = changes.get(milestone.id)
    if (!change) return [milestone]
    if (change.remove) return []
    const { name, date, done } = change
    return [{ ...milestone, ...(name !== undefined && { name: name.trim() }), ...(date !== undefined && { date: shortDay(date) }), ...(done !== undefined && done !== milestone.done && { done, count: done ? milestone.total : milestone.count }) }]
  })
  return [...kept, ...asked.flatMap(({ id, name = '', date = null, done = false }) => (id === undefined ? [{ id: newId(), name: name.trim(), date: shortDay(date), done, count: 0, total: 0 }] : []))]
}

const milestoneId = () => `m-${randomUUID()}`

export function projectsWrites({ platform: { clock }, people, records }: AgentParts): ProjectsWrites {
  const noteOf = (reader: Reader, text: string): ActivityNote => ({ id: `act-${randomUUID()}`, who: storedPerson(reader.workspace, reader.person), text, time: clock.now().toISOString() })

  return {
    async nextProjectId(tx, workspace, name) {
      await lockAccount(tx, workspace)
      const base = projectSlug(name)
      const { rows } = await tx.query<{ id: string }>('select id from workspace_records where account_id = $1 and collection = $2 and not deleted and (id = $3 or starts_with(id, $4))', [workspace, 'projects', base, `${base}-`])
      const taken = new Set(rows.map(({ id }) => id))
      let [id, n] = [base, 2]
      while (taken.has(id)) id = `${base}-${n++}`
      return id
    },

    async firstNames(tx, reader, ids) {
      const rows = await records().forAgents.openRows<string>(tx, reader, 'people', { ids, fields: ['first', 'name'] })
      return new Map(rows.map(({ id, data }) => [id, String(data?.['first'] || data?.['name'] || 'Someone')]))
    },

    dayOf,

    endsEarly(project, { start, target }) {
      if (!start && !target) return false
      const [from, to] = [start === undefined ? dayOf(project?.start) : start, target === undefined ? dayOf(project?.target) : target]
      return !!from && !!to && to < from && !from
    },

    projectFrom(reader, by, { name, team, summary = '', body, status = 'backlog', priority = 'none', lead = null, members = [], start = null, target = null, labels = [], milestones = [] }) {
      return {
        name: name.trim(), team: team.id, health: 'On track', priority, lead: lead?.id ?? null, creator: storedPerson(reader.workspace, reader.person), start: shortDay(start), target: shortDay(target),
        issues: 0, progress: 0, status, initiative: null, summary: summary.trim(), description: '', ...(body?.length && describedBy(body)), members: leadFirst(lead?.id ?? null, [...new Set(members)]),
        labels: [...new Set(labels)], color: null, resources: [], milestones: milestonesAfter([], milestones, milestoneId), counts: NO_COUNTS, activity: [noteOf(reader, `${by} created the project`)],
      }
    },

    projectChange(by, project, asked) {
      const lines: string[] = []
      const data: Partial<Project> = {}
      const set = <F extends keyof Project>(field: F, value: Project[F] | undefined, line?: string) => {
        if (value === undefined || value === (project[field] ?? (value === '' || value === 'none' ? value : null))) return
        data[field] = value
        if (line) lines.push(`${by} ${line}`)
      }
      const setList = (field: 'members' | 'labels', value: string[]) => {
        if (value.join('\0') !== (project[field] ?? []).join('\0')) data[field] = value
      }
      const { name, summary, body, status, priority, lead, members, start, target, team, labels, milestones } = asked
      set('name', name?.trim())
      set('summary', summary?.trim())
      if (body) Object.assign(data, describedBy(body))
      set('status', status, status && `changed status to ${STATUS_WORDS[status]}`)
      set('priority', priority, priority && `changed priority to ${PRIORITY_WORDS[priority]}`)
      if (lead !== undefined) set('lead', lead?.id ?? null, lead ? `changed the lead to ${lead.first}` : 'removed the lead')
      const leads = data.lead === undefined ? project.lead : data.lead
      const before = data.lead ? leadFirst(data.lead, project.members ?? []) : project.members ?? []
      if (members || data.lead) setList('members', members ? chosen(before, leads && !members.includes(leads) ? [leads, ...members] : members) : before)
      if (start !== undefined) set('start', shortDay(start), start ? `set the start date to ${shortDay(start)}` : 'cleared the start date')
      if (target !== undefined) set('target', shortDay(target), target ? `set the target to ${shortDay(target)}` : 'cleared the target')
      if (team) set('team', team.id, `moved the project to ${team.name}`)
      if (labels) setList('labels', chosen(project.labels ?? [], labels))
      if (milestones?.length) {
        const next = milestonesAfter(project.milestones ?? [], milestones, milestoneId)
        if (JSON.stringify(next) !== JSON.stringify(project.milestones ?? [])) data.milestones = next
      }
      return { data, lines }
    },

    async updateFrom(tx, reader, project, { id, lines, health }) {
      const { rows } = await tx.query<{ status: string | null; n: number }>(
        `select data ->> 'status' as status, count(*)::int as n from workspace_records
         where account_id = $1 and collection = 'issues' and not deleted and data ->> 'project' = $2 group by 1`,
        [reader.workspace, project.id],
      )
      const counts = { ...NO_COUNTS }
      for (const { status, n } of rows) {
        const as = countedAs(status)
        if (as) counts[as] += n
      }
      const total = counts.done + counts.active + counts.todo
      const said = lines.map(line => line.trim()).filter(Boolean)
      return {
        id, kind: 'project', target: project.id, who: storedPerson(reader.workspace, reader.person), date: clock.now().toISOString(), health: health ?? (project.health || 'On track'),
        style: 'bullets', lines: said, summary: said[0] ?? '', links: [], pct: total ? Math.round(counts.done / total * 100) : 0,
      }
    },

    takesUpdates: async (tx, { workspace }) => !(await people.isShared(tx, workspace)) || !!workspace,

    async createProject(tx, reader, agent, { key, id, project }) {
      return (await records().mutate<string>(reader, 'browser', [{ mutationId: key, collection: 'projects', id, op: 'put', baseRev: 0, data: { id, ...project } }], { tx, agent }))[0]
    },

    async changeProject(tx, reader, agent, { key, stored, by, change: { data, lines }, update }) {
      const said = [...lines, ...(update ? [`${by} posted a project update`] : [])].map(text => noteOf(reader, text))
      const puts: Mutation[] = [
        { mutationId: key, collection: 'projects', id: stored.id, op: 'patch', baseRev: stored.rev, data: { ...data, ...(update && { health: update.health }), ...(said.length && { activity: [...said.toReversed(), ...stored.data.activity ?? []] }) } },
        ...(update ? [{ mutationId: `${key}:update`, collection: 'updates', id: update.id, op: 'put' as const, baseRev: 0, data: { ...update } }] : []),
      ]
      return records().mutate<string>(reader, 'browser', puts, { tx, agent })
    },
  }
}
