import { agentDocument, agentIssue } from './access.js'
import { knownFiles } from './sentWith.js'

export function workSources(state, issueId) {
  const issue = state.issues.find(i => i.id === issueId)
  if (!issue) return []
  const project = issue.project ? state.projects.find(p => p.id === issue.project) : null
  const ofWork = d => d.issue === issue.id || (!!project && (d.project === project.id || (project.resources ?? []).includes(d.id)))
  return state.documents.filter(d => ofWork(d) && agentDocument(state, d)).map(d => d.id)
}

export function buildInputs(state, issueId) {
  const issue = state.issues.find(i => i.id === issueId)
  return { files: (issue?.files ?? []).map(f => ({ fileId: f.fileId })), sources: workSources(state, issueId) }
}

export function buildSends(state, issueId, inputs = buildInputs(state, issueId)) {
  const issue = state.issues.find(i => i.id === issueId && agentIssue(state, i)) ?? null
  const docs = inputs.sources.map(id => state.documents.find(d => d.id === id)).filter(Boolean)
  const known = knownFiles(state.projects, state.issues)
  const files = inputs.files.map(({ fileId }) => ({ fileId, name: known.get(fileId)?.name ?? fileId, unread: null, image: known.get(fileId)?.text === 'none' }))
  if (!docs.length && !files.length) return null
  return { issue: issue && { id: issue.id, title: issue.title }, docs: docs.map(d => ({ id: d.id, title: d.title, deck: d.kind === 'deck' })), files }
}
