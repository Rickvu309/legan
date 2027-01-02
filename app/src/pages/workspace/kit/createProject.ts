import type { Milestone, PriorityId, ProjectStatus, Team } from '../../../../../shared/index.ts'
import { getState, insert, patch, uid } from '../../../lib/store.ts'
import { stamped } from '../../../lib/when.ts'
import { slug } from './lists.ts'

type NewProjectRecord = {
  name: string
  team: string
  summary?: string
  description?: string
  status?: ProjectStatus
  priority?: PriorityId
  lead?: string | null
  members?: string[]
  start?: string
  target?: string
  initiative?: string | null
  labels?: string[]
  resources?: string[]
  milestones?: Milestone[]
  color?: string | null
}

export const startingTeam = (teams: readonly Team[], wanted?: string): string | undefined =>
  (teams.find(one => one.id === wanted) ?? teams.find(one => one.joined) ?? teams[0])?.id

export function createProject(written: NewProjectRecord): string {
  const { projects, people, session: { me } } = getState()
  const { name, team, summary = '', description = '', status = 'backlog', priority = 'none', lead = null, members = [], start = '', target = '', initiative = null, labels = [], resources = [], milestones = [], color = null } = written
  const id = slug(name, projects.map(one => one.id))
  insert('projects', {
    id, name: name.trim(), team, health: 'On track', priority, lead, creator: me, start, target, issues: 0, progress: 0, status, initiative,
    summary: summary.trim(), description: description.trim(), members: lead ? [...new Set([lead, ...members])] : members, labels, color, resources, milestones, counts: { done: 0, active: 0, todo: 0 },
    activity: [{ id: uid('act'), who: me, text: `${people.find(one => one.id === me)?.first} created the project`, time: stamped('Today') }],
  })
  if (initiative) patch('initiatives', initiative, current => ({ projects: [...(current.projects || []), id] }))
  return id
}
