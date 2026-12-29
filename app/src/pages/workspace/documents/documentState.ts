import type { Block, DeletedDocument, Doc, DocAccessRole, DocumentAccess, LibraryItem, LibraryKind, Project, Team } from '../../../../../shared/index.ts'
import type { AppState } from '../../../lib/store.ts'
import { available } from '../../../lib/available.ts'
import { besideOthers } from '../../../lib/rights/rights.ts'
import { availableTeam } from '../../../lib/teamState.ts'
import { dateGroup, dates, recentGroup, recentlyEdited } from './documentDates.ts'

type Placed = Pick<Doc, 'access' | 'visibility' | 'draft'> & { owner?: Doc['owner'] | undefined }

type Located = Pick<Doc, 'project' | 'team'>

type TeamProject = Pick<Project, 'id' | 'team'>

type Listed = Doc & { libGroup?: string; libKind?: LibraryKind | undefined }

type Scope = { visibility: string; team?: string; draft?: boolean }

const EDIT_ROLES: readonly (DocAccessRole | null)[] = ['Owner', 'Can edit']

export function visibleSelection(selected: Set<string>, ids: readonly string[]): Set<string> {
  if (!selected.size) return selected
  const missing = new Set(selected)
  for (const id of ids) {
    missing.delete(id)
    if (!missing.size) return selected
  }
  return new Set([...selected].filter(id => !missing.has(id)))
}

export function documentRole(doc: Placed, me: string | null | undefined): DocAccessRole | null {
  if (doc.owner === me) return 'Owner'
  const shared = doc.access?.find(entry => entry.person === me)
  if (shared) return shared.role
  if (doc.visibility === 'Only you' || doc.draft) return null
  if (!doc.access) return 'Can edit'
  return doc.visibility === 'Workspace' ? 'Can view' : null
}

export const mayDownload = (state: Pick<AppState, 'settings' | 'workspace'>): boolean =>
  state.settings.features?.documents?.export !== false || (besideOthers(state) && state.workspace.role === 'Owner')

type LinkBlock = Extract<Block, { type: 'issue' | 'doc' }>

export function linkedName(s: Pick<AppState, 'documents' | 'issues' | 'session'>, { type, ref }: Pick<LinkBlock, 'type' | 'ref'>): string {
  if (type === 'issue') {
    const issue = s.issues.find(one => one.id === ref)
    return issue ? `${issue.id} ${issue.title}` : 'An issue you can’t open'
  }
  const doc = s.documents.find(one => one.id === ref)
  return doc && documentRole(doc, s.session.me) ? doc.title || 'Untitled' : 'A document you can’t open'
}

export function documentScope(query: { scope?: string; team?: string | null }, teams: readonly Pick<Team, 'id' | 'name' | 'joined' | 'archived'>[], access?: DocumentAccess): Scope {
  if (query.scope === 'workspace') return { visibility: 'Workspace' }
  const team = teams.find(t => !t.archived && t.id === query.team)
    || (access === 'Team' && teams.find(t => t.joined && !t.archived))
  if (team) return { team: team.id, visibility: team.name }
  return access === 'Workspace' ? { visibility: 'Workspace' } : { visibility: 'Only you', draft: true }
}

export const canEditDocument = (doc: Placed, me: string | null | undefined): boolean => EDIT_ROLES.includes(documentRole(doc, me))
export const canDeleteDocument = (doc: Placed, me: string | null | undefined, beside: boolean): boolean => (beside ? documentRole(doc, me) === 'Owner' : canEditDocument(doc, me))
export const documentTeam = (doc: Located, projects: readonly TeamProject[]): string | null | undefined => projects.find(p => p.id === doc.project)?.team || doc.team

type AssignState = Pick<AppState, 'settings' | 'people' | 'session' | 'teams'>

export function canAssign(s: AssignState, teamId?: string | null): boolean {
  const agent = available('agentAccess') ? s.settings.agent : null
  if (agent && !agent.enabled) return false
  const me = s.people.find(p => p.id === s.session.me)
  if (!me || me.role === 'Guest' || (agent?.assigners === 'Admins only' && me.role !== 'Admin')) return false
  if (!teamId) return true
  const team = s.teams.find(t => t.id === teamId)
  return !!team && availableTeam(team) && (!agent || agent.teams.includes(teamId) &&
    (agent.assigners !== 'Team members' || !!team.members?.includes(me.id)))
}

export function agentDocument(s: AssignState & Pick<AppState, 'projects'>, doc: Doc): boolean {
  const team = documentTeam(doc, s.projects)
  return !!documentRole(doc, s.session.me) && canAssign(s, team)
}

type Titled = Placed & Pick<Doc, 'id' | 'title'> & Parameters<typeof recentlyEdited>[0][number]

export const linksTo = (doc: Pick<Doc, 'id' | 'title'>, link: string): boolean => link === doc.id || link === doc.title

export const linkedDocument = <D extends Titled>(documents: readonly D[], link: string, me: string | null | undefined): D | undefined => {
  const named = documents.find(doc => doc.id === link)
  return recentlyEdited((named ? [named] : documents.filter(doc => doc.title === link)).filter(doc => documentRole(doc, me)))[0]
}

export const canLinkFromHome = (doc: Pick<Doc, 'draft' | 'visibility'>): boolean => !doc.draft && doc.visibility !== 'Only you'

export type LocationChange = Partial<Doc> | ((doc: Pick<Doc, 'access'>) => Partial<Doc>)

export const toPrivate = ({ access }: Pick<Doc, 'access'>): Partial<Doc> => ({ team: undefined, project: undefined, visibility: 'Restricted', draft: !access })

export function documentLocationChange(doc: Pick<Doc, 'pinnedToTeam' | 'draft' | 'visibility' | 'project' | 'team' | 'access'>, change: LocationChange, projects: readonly TeamProject[]): Partial<Doc> {
  const changes = typeof change === 'function' ? change(doc) : change
  const next = { ...doc, ...changes }
  if (doc.pinnedToTeam && (!canLinkFromHome(next) || doc.pinnedToTeam !== documentTeam(next, projects))) {
    return { ...changes, pinnedToTeam: null }
  }
  return changes
}

export const listedOwner = (doc: Pick<Doc, 'owner' | 'createdBy'>, me: string): string | null => doc.owner ?? (doc.createdBy === 'legan' ? me : null)

type TabSource = {
  documents: readonly Doc[]
  library?: readonly LibraryItem[]
  projects: readonly TeamProject[]
  me: string
  place?: (doc: Doc) => Partial<Doc>
}

export function documentLocations(projects: readonly Pick<Project, 'id' | 'name'>[], teams: readonly Pick<Team, 'id' | 'name'>[]) {
  const projectNames = new Map<Doc['project'], string>()
  const teamNames = new Map<Doc['team'], string>()
  for (const { id, name } of projects) if (!projectNames.has(id)) projectNames.set(id, name)
  for (const { id, name } of teams) if (!teamNames.has(id)) teamNames.set(id, name)
  return (doc: Located & Pick<Doc, 'visibility'>) =>
    (doc.project && projectNames.get(doc.project)) || teamNames.get(doc.team) || (doc.visibility === 'Workspace' ? 'Workspace' : 'Private')
}

export function teamsForDocuments(documents: readonly Located[], projects: readonly TeamProject[]) {
  if (documents.length < 2 || !projects.length) return (doc: Located) => documentTeam(doc, projects)
  const projectTeams = new Map<Doc['project'], string>()
  for (const { id, team } of projects) if (!projectTeams.has(id)) projectTeams.set(id, team)
  return (doc: Located) => projectTeams.get(doc.project) || doc.team
}

export function documentsForTab({ documents, library, projects, me, place = () => ({}) }: TabSource, tab: string, teamId?: string | null): Listed[] {
  const available = documents.filter(doc => documentRole(doc, me))
  if (teamId) {
    const eligible = available.filter(doc => !doc.sample && canLinkFromHome(doc))
    const teamOf = teamsForDocuments(eligible, projects)
    return eligible.filter(doc => teamOf(doc) === teamId)
  }
  if (tab === 'workspace') return available.map(doc => doc.visibility ? doc : { ...doc, ...place(doc) }).filter(doc => !doc.draft && doc.visibility === 'Workspace')
  if (tab === 'library') {
    const byId = new Map(available.map(doc => [doc.id, doc]))
    return library!.filter(row => byId.has(row.doc)).map(row => ({
      ...byId.get(row.doc) as Doc, libGroup: row.group, libKind: row.kind,
    }))
  }
  if (tab === 'mine') return available.filter(doc => listedOwner(doc, me) === me)
  if (tab === 'shared') return available.filter(doc => doc.owner !== me && doc.access?.some(entry => entry.person === me))
  return available.filter(doc => !doc.unlisted || doc.viewed || doc.pinned || doc.touched)
}

type Grouping = { tab: string; group: string; projects: readonly TeamProject[]; teams: readonly Pick<Team, 'id'>[] }

export function documentSections(sorted: Listed[], { tab, group, projects, teams }: Grouping) {
  const sections = (order: string[], key: (doc: Listed) => string | undefined) => {
    const groups = Map.groupBy(sorted, doc => key(doc))
    return order.map(id => ({ id, items: groups.get(id) ?? [] })).filter(s => s.items.length)
  }
  if (group === 'date') return sections(dates, tab === 'recent' ? recentGroup : dateGroup)
  if (group === 'library') return sections(['Project files', 'Writing samples', 'Templates'], doc => doc.libGroup)
  if (group === 'location') {
    const teamOf = teamsForDocuments(sorted, projects)
    return sections(['workspace', ...teams.map(t => t.id), 'private'], doc =>
      teamOf(doc) || (doc.visibility === 'Workspace' && !doc.draft ? 'workspace' : 'private'))
  }
  return sorted.length ? [{ id: '', items: sorted }] : []
}

const retention = 30 * 24 * 60 * 60 * 1000

const sameDeletion = (row: DeletedDocument | undefined, entry: DeletedDocument): boolean => row === entry || row?.doc?.id === entry.doc.id

type Session = Pick<AppState['session'], 'me' | 'workspace'>

export function expiredDeletions(state: Pick<AppState, 'deletedDocuments'>, now: number = Date.now()): DeletedDocument[] {
  return state.deletedDocuments.filter(entry => !(now - entry.time < retention))
}

export function recentDeletions(state: Pick<AppState, 'deletedDocuments'> & { session: Session }, now: number = Date.now()): DeletedDocument[] {
  return state.deletedDocuments.filter(entry => entry.workspace === state.session.workspace &&
    entry.user === state.session.me && now - entry.time < retention)
}

type DeleteSource = Pick<AppState, 'documents' | 'pins' | 'library'> & { session: Session; projects: readonly Pick<Project, 'id' | 'resources'>[]; workspace?: { isShared?: boolean } }

export function deleteSnapshot(state: DeleteSource, id: string, time: number = Date.now()): DeletedDocument | null {
  const doc = state.documents.find(d => d.id === id)
  const { me, workspace } = state.session
  if (!doc || !canDeleteDocument(doc, me, !!state.workspace?.isShared)) return null
  const personal = doc.owner === me && !doc.team && !doc.project && doc.visibility !== 'Workspace'
    && !doc.access?.some(a => a.person !== me)
  return {
    id: doc.id, doc, user: me, workspace, personal, time,
    children: state.documents.filter(d => d.parent === id).map(d => d.id),
    projects: state.projects.filter(p => p.resources?.includes(id)).map(p => p.id),
    pin: state.pins.indexOf(id),
    library: state.library.filter(row => row.doc === id),
  }
}

type RemoveSource<P> = Pick<AppState, 'documents' | 'pins' | 'library'> & { session: Pick<Session, 'me'>; projects: readonly P[]; workspace?: { isShared?: boolean } }

export function withoutDocument<P extends Pick<Project, 'id' | 'resources'>>(s: RemoveSource<P>, id: string, projects: readonly string[]) {
  const alone = !s.workspace?.isShared
  return {
    documents: s.documents.filter(d => d.id !== id).map(d => (d.parent === id && (alone || canEditDocument(d, s.session.me)) ? { ...d, parent: undefined } : d)),
    ...(alone && { pins: s.pins.filter(x => x !== id) }),
    library: s.library.filter(row => row.doc !== id),
    projects: s.projects.map(p => (projects.includes(p.id) ? { ...p, resources: p.resources!.filter(x => x !== id) } : p)),
  }
}

type RestoreSource<P extends Pick<Project, 'id' | 'resources'>> = Pick<AppState, 'deletedDocuments' | 'documents' | 'pins' | 'library'> & { session: Session; projects: readonly P[]; workspace?: { isShared?: boolean } }

export function restoreSnapshot<P extends Pick<Project, 'id' | 'resources'>>(state: RestoreSource<P>, entry: DeletedDocument, now: number = Date.now()) {
  const { doc, projects, children, pin } = entry
  if (entry.user !== state.session.me || entry.workspace !== state.session.workspace) return null
  if (entry.personal && !recentDeletions(state, now).some(row => sameDeletion(row, entry))) return null
  if (state.documents.some(d => d.id === doc.id)) return null
  const pins = [...state.pins]
  const alone = !state.workspace?.isShared
  if (alone && pin >= 0 && !pins.includes(doc.id)) pins.splice(pin, 0, doc.id)
  return {
    deletedDocuments: state.deletedDocuments.filter(row => !sameDeletion(row, entry)),
    documents: [doc, ...state.documents.map(d => children.includes(d.id) && !d.parent ? { ...d, parent: doc.id } : d)],
    ...(alone && { pins }),
    library: [...state.library, ...entry.library.filter(row => !state.library.some(r => r.id === row.id))],
    projects: state.projects.map(p => projects.includes(p.id) && !p.resources!.includes(doc.id)
      ? { ...p, resources: [...p.resources!, doc.id] } : p),
  }
}
