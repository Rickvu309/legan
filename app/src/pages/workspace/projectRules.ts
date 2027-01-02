import type { HealthLabel, Label, Milestone, Person, PriorityId, Project, ProjectStatus, Team, Update } from '../../../../shared/index.ts'
import { available } from '../../lib/available.ts'
import { may } from '../../lib/rights/rights.ts'
import { patch, uid, update } from '../../lib/store.ts'
import { stamped } from '../../lib/when.ts'
import { TODAY_SHORT, nowTime } from './kit/dates.ts'

type Changed = readonly [changes: Partial<Project>, note?: string]
type Form = Pick<Project, 'name' | 'team' | 'status' | 'priority' | 'lead' | 'start' | 'target' | 'initiative' | 'color'> & Required<Pick<Project, 'summary' | 'description' | 'members' | 'labels' | 'resources' | 'milestones'>>
type Written = Pick<Update, 'kind' | 'target' | 'health' | 'links'> & { author: string; lines: readonly { text: string }[]; pct: number | null }

export function addActivity(coll: 'projects' | 'initiatives', id: string, text: string, who?: string): void {
  update(s => {
    const me = who || s.session.me
    return { [coll]: s[coll].map(x => (x.id === id ? { ...x, activity: [{ id: uid('act'), who: me, text, time: stamped('Today, ' + nowTime()) }, ...(x.activity || [])] } : x)) }
  })
}

export function setProject(id: string, changes: Partial<Project>, note?: string | null): void {
  patch('projects', id, changes)
  if (note) addActivity('projects', id, note)
}

const toggled = (list: readonly string[], id: string): string[] => (list.includes(id) ? list.filter(one => one !== id) : [...list, id])

export const membersWith = (lead: string | null, members: string[]): string[] => (lead ? [...new Set([lead, ...members])] : members)

const withMilestone = (all: readonly Milestone[], id: string, changed: (milestone: Milestone) => Milestone): Milestone[] => all.map(one => (one.id === id ? changed(one) : one))

export const milestonesAfter = {
  adding: (all: readonly Milestone[], name: string, date: string): Milestone[] => [...all, { id: uid('m'), name: name.trim(), date, done: false, count: 0, total: 0 }],
  toggling: (all: readonly Milestone[], id: string) => withMilestone(all, id, one => ({ ...one, done: !one.done, count: !one.done ? one.total : one.count })),
  dating: (all: readonly Milestone[], id: string, date: string) => withMilestone(all, id, one => ({ ...one, date })),
  removing: (all: readonly Milestone[], id: string): Milestone[] => all.filter(one => one.id !== id),
}

export const projectOf = (form: Form, { id, me, first }: { id: string; me: string; first: string | undefined }): Project => ({
  id, name: form.name.trim(), team: form.team, health: 'On track', priority: form.priority, lead: form.lead, creator: me, start: form.start, target: form.target, issues: 0, progress: 0, status: form.status, initiative: form.initiative,
  summary: form.summary.trim(), description: form.description.trim(), members: membersWith(form.lead, form.members), labels: form.labels, color: form.color, resources: form.resources, milestones: form.milestones, counts: { done: 0, active: 0, todo: 0 },
  activity: [{ id: uid('act'), who: me, text: `${first} created the project`, time: stamped('Today') }],
})

export const describedBy = (blocks: { text?: string }[]): { description: string; descriptionBody: unknown[] } =>
  ({ descriptionBody: blocks, description: blocks.map(b => b.text).filter(Boolean).join('\n') })

export const projectChange = {
  name: (name: string): Changed => [{ name }],
  summary: (summary: string): Changed => [{ summary }],
  status: (who: string, { id, label }: { id: ProjectStatus; label: string }): Changed => [{ status: id }, `${who} changed status to ${label}`],
  priority: (who: string, { id, label }: { id: PriorityId; label: string }): Changed => [{ priority: id }, `${who} changed priority to ${label}`],
  noLead: (who: string): Changed => [{ lead: null }, `${who} removed the lead`],
  lead: (who: string, { id, first }: Pick<Person, 'id' | 'first'>, members: string[]): Changed => [{ lead: id, members: membersWith(id, members) }, `${who} changed the lead to ${first}`],
  member: (id: string, members: string[]): Changed => [{ members: toggled(members, id) }],
  team: (who: string, { id, name }: Pick<Team, 'id' | 'name'>): Changed => [{ team: id }, `${who} moved the project to ${name}`],
  label: ({ id }: Pick<Label, 'id'>, labels: string[]): Changed => [{ labels: toggled(labels, id) }],
  start: (who: string, date: string): Changed => [{ start: date }, date ? `${who} set the start date to ${date}` : `${who} cleared the start date`],
  target: (who: string, date: string): Changed => [{ target: date }, date ? `${who} set the target to ${date}` : `${who} cleared the target`],
}

export function updateOf({ kind, target, author, health, lines, links, pct }: Written): Update | null {
  const said = lines.map(line => line.text.trim()).filter(Boolean)
  const [summary] = said
  if (summary === undefined) return null
  return { id: uid('u'), kind, target, who: author, ...(available('demoCalendar') ? { date: TODAY_SHORT, time: nowTime() } : { date: stamped('') }), health, style: 'bullets', lines: said, summary, links, ...(pct !== null && { pct }) }
}

export function tellUpdate({ kind, target, who }: Update, health: HealthLabel, first: string | undefined): void {
  const coll = kind === 'project' ? 'projects' : 'initiatives'
  patch(coll, target, { health })
  addActivity(coll, target, `${first || 'Someone'} posted ${kind === 'project' ? 'a project' : 'an initiative'} update`, who)
}

export function postUpdate(posted: Update, health: HealthLabel, first: string | undefined): void {
  update(s => ({ updates: [posted, ...s.updates] }))
  const pageTells = posted.kind === 'initiative' ? may('initiatives') : available('localProjectUpdates')
  if (pageTells) tellUpdate(posted, health, first)
}
