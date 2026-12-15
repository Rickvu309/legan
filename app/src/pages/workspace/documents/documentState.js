// An explicit access list takes precedence over the sample team's default access.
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

export const canEditDocument = (doc, me) => ['Owner', 'Can edit'].includes(documentRole(doc, me))
export const documentTeam = (doc, projects) => projects.find(p => p.id === doc.project)?.team || doc.team

export function documentsForTab({ documents, library, projects, me }, tab, teamId) {
  const available = documents.filter(doc => documentRole(doc, me))
  if (teamId) return available.filter(doc => documentTeam(doc, projects) === teamId)
  if (tab === 'library') {
    const byId = new Map(available.map(doc => [doc.id, doc]))
    return library.filter(row => byId.has(row.doc)).map(row => ({
      ...byId.get(row.doc), libGroup: row.group, libKind: row.kind,
    }))
  }
  if (tab === 'mine') return available.filter(doc => doc.owner === me)
  if (tab === 'shared') return available.filter(doc => doc.owner !== me && doc.access?.some(entry => entry.person === me))
  return available.filter(doc => !doc.unlisted || doc.viewed || doc.pinned || doc.touched)
}

export const activityTime = doc => Math.max(doc.viewed || 0, doc.touched || 0)
