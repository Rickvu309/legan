import { agentDocument, agentIssue } from './access.ts'
import { knownFiles } from './sentWith.ts'
import type { Doc } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

type BuildState = Parameters<typeof agentDocument>[0] & Pick<AppState, 'issues' | 'documents'>

export function workSources(state: BuildState, issueId: string): string[] {
  const issue = state.issues.find(i => i.id === issueId)
  if (!issue) return []
  const project = issue.project ? state.projects.find(p => p.id === issue.project) : null
  const ofWork = (d: Doc): boolean => d.issue === issue.id || (!!project && (d.project === project.id || (project.resources ?? []).includes(d.id)))
  return state.documents.filter(d => ofWork(d) && agentDocument(state, d)).map(d => d.id)
}

export function buildInputs(state: BuildState, issueId: string): { files: { fileId: string }[]; sources: string[] } {
  const issue = state.issues.find(i => i.id === issueId)
  return { files: (issue?.files ?? []).map(f => ({ fileId: f.fileId })), sources: workSources(state, issueId) }
}

export function buildSends(state: BuildState, issueId: string, inputs: ReturnType<typeof buildInputs> = buildInputs(state, issueId)) {
  const issue = state.issues.find(i => i.id === issueId && agentIssue(state, i)) ?? null
  const docs = inputs.sources.map(id => state.documents.find(d => d.id === id)).filter((d): d is Doc => Boolean(d))
  const known = knownFiles(state.projects, state.issues)
  const files = inputs.files.map(({ fileId }) => ({ fileId, name: known.get(fileId)?.name ?? fileId, unread: null, image: known.get(fileId)?.text === 'none' }))
  if (!docs.length && !files.length) return null
  return { issue: issue && { id: issue.id, title: issue.title }, docs: docs.map(d => ({ id: d.id, title: d.title, kind: d.kind })), files }
}
