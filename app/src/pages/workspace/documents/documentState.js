export function documentRole(doc, me) {
  if (doc.owner === me) return 'Owner'
  const shared = doc.access?.find(entry => entry.person === me)
  if (shared) return shared.role
  if (doc.visibility === 'Only you' || doc.draft) return null
  if (!doc.access) return 'Can edit'
  return doc.visibility === 'Workspace' ? 'Can view' : null
}

export function documentScope(query, teams, access) {
  if (query.scope === 'workspace') return { visibility: 'Workspace' }
  const team = teams.find(t => !t.archived && t.id === query.team)
    || (access === 'Team' && teams.find(t => t.joined && !t.archived))
  if (team) return { team: team.id, visibility: team.name }
  return access === 'Workspace' ? { visibility: 'Workspace' } : { visibility: 'Only you', draft: true }
}

export const documentIcon = doc => doc?.kind === 'deck' ? 'deck' : 'docRow'

export const canEditDocument = (doc, me) => ['Owner', 'Can edit'].includes(documentRole(doc, me))
export const documentTeam = (doc, projects) => projects.find(p => p.id === doc.project)?.team || doc.team
export const canLinkFromHome = doc => !doc.draft && doc.visibility !== 'Only you'

export function documentLocationChange(doc, changes, projects) {
  const next = { ...doc, ...changes }
  if (doc.pinnedToTeam && (!canLinkFromHome(next) || doc.pinnedToTeam !== documentTeam(next, projects))) {
    return { ...changes, pinnedToTeam: null }
  }
  return changes
}

export const listedOwner = (doc, me) => doc.owner ?? (doc.createdBy === 'legan' ? me : null)

export function documentsForTab({ documents, library, projects, me, place = () => ({}) }, tab, teamId) {
  const available = documents.filter(doc => documentRole(doc, me))
  if (teamId) return available.filter(doc => canLinkFromHome(doc) && documentTeam(doc, projects) === teamId)
  if (tab === 'workspace') return available.map(doc => doc.visibility ? doc : { ...doc, ...place(doc) }).filter(doc => !doc.draft && doc.visibility === 'Workspace')
  if (tab === 'library') {
    const byId = new Map(available.map(doc => [doc.id, doc]))
    return library.filter(row => byId.has(row.doc)).map(row => ({
      ...byId.get(row.doc), libGroup: row.group, libKind: row.kind,
    }))
  }
  if (tab === 'mine') return available.filter(doc => listedOwner(doc, me) === me)
  if (tab === 'shared') return available.filter(doc => doc.owner !== me && doc.access?.some(entry => entry.person === me))
  return available.filter(doc => !doc.unlisted || doc.viewed || doc.pinned || doc.touched)
}

export const activityTime = doc => Math.max(doc.viewed || 0, doc.touched || 0)

const retention = 30 * 24 * 60 * 60 * 1000

const sameDeletion = (row, entry) => row === entry || row?.doc?.id === entry.doc.id

export function expiredDeletions(state, now = Date.now()) {
  return state.deletedDocuments.filter(entry => !(now - entry.time < retention))
}

export function recentDeletions(state, now = Date.now()) {
  return state.deletedDocuments.filter(entry => entry.workspace === state.session.workspace &&
    entry.user === state.session.me && now - entry.time < retention)
}

export function deleteSnapshot(state, id, time = Date.now()) {
  const doc = state.documents.find(d => d.id === id)
  const { me, workspace } = state.session
  if (!doc || !canEditDocument(doc, me)) return null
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

export function restoreSnapshot(state, entry, now = Date.now()) {
  const { doc, projects, children, pin } = entry
  if (entry.user !== state.session.me || entry.workspace !== state.session.workspace) return null
  if (entry.personal && !recentDeletions(state, now).some(row => sameDeletion(row, entry))) return null
  if (state.documents.some(d => d.id === doc.id)) return null
  const pins = [...state.pins]
  if (pin >= 0 && !pins.includes(doc.id)) pins.splice(pin, 0, doc.id)
  return {
    deletedDocuments: state.deletedDocuments.filter(row => !sameDeletion(row, entry)),
    documents: [doc, ...state.documents.map(d => children.includes(d.id) && !d.parent ? { ...d, parent: doc.id } : d)],
    pins,
    library: [...state.library, ...entry.library.filter(row => !state.library.some(r => r.id === row.id))],
    projects: state.projects.map(p => projects.includes(p.id) && !p.resources.includes(doc.id)
      ? { ...p, resources: [...p.resources, doc.id] } : p),
  }
}
