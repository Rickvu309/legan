import type { Doc, DocAccessRole, PersonRole } from '../../../../shared/index.ts'
import type { Reader } from './index.ts'

type DocumentPlace = Partial<Pick<Doc, 'owner' | 'access' | 'visibility' | 'draft' | 'team' | 'project'>>
type Places = {
  role: PersonRole | 'Owner'
  teams: ReadonlyMap<string, { access: string; members: readonly string[] }>
  projects: ReadonlyMap<string, { team: string | null | undefined; members: readonly string[] }>
}

function placeRole(doc: DocumentPlace, person: string, places: Places): DocAccessRole | null {
  const visibility = doc.visibility?.trim()
  if (doc.draft || !visibility || visibility === 'Only you' || visibility === 'Restricted') return null
  const project = doc.project ? places.projects.get(doc.project) : undefined
  if (doc.project && !project) return null
  if (project && project.team === undefined && visibility === 'Workspace') return null
  const teamId = project ? project.team : doc.team
  const team = teamId ? places.teams.get(teamId) : undefined
  if (team && team.access !== 'open') return team.members.includes(person) ? 'Can edit' : null
  if (project && project.team !== null && !team && places.role !== 'Owner') return null
  if (project?.members.includes(person)) return 'Can edit'
  if (teamId) return team && places.role !== 'Guest' ? 'Can edit' : null
  return !project && doc.visibility === 'Workspace' && places.role !== 'Guest' ? 'Can view' : null
}

export function roleOf(doc: DocumentPlace, { person }: Reader, places: Places): DocAccessRole | null {
  if (doc.owner ? doc.owner === person : places.role === 'Owner') return 'Owner'
  let role = placeRole(doc, person, places)
  if (!Array.isArray(doc.access)) return role
  for (const entry of doc.access) {
    if (entry?.person !== person) continue
    if (entry.role === 'Owner') return 'Owner'
    if (entry.role === 'Can edit' || (entry.role === 'Can view' && !role)) role = entry.role
  }
  return role
}
