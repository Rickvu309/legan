import { agentDocument, agentIssue, writtenAt } from './access.ts'
import { knownFiles } from './sentWith.ts'
import type { Doc } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

type BuildState = Parameters<typeof agentDocument>[0] & Pick<AppState, 'issues' | 'documents'>

const LIMIT = 50

function workDocuments(state: BuildState, issueId: string): Doc[] {
  const issue = state.issues.find(i => i.id === issueId)
  if (!issue) return []
  const project = issue.project ? state.projects.find(p => p.id === issue.project) : null
  const ofWork = (d: Doc): boolean => d.issue === issue.id || (!!project && (d.project === project.id || (project.resources ?? []).includes(d.id)))
  return state.documents.filter(d => ofWork(d) && agentDocument(state, d))
}

function selectedSources(documents: Doc[], issueId: string) {
  if (documents.length <= LIMIT) return documents.map(d => d.id)
  return documents.toSorted((a, b) =>
    Number(b.issue === issueId) - Number(a.issue === issueId) || writtenAt(b, true) - writtenAt(a, true)
  ).slice(0, LIMIT).map(d => d.id)
}

export function workSources(state: BuildState, issueId: string): string[] {
  return selectedSources(workDocuments(state, issueId), issueId)
}

function selectedFiles(files: { fileId: string }[]) {
  return files.slice(-LIMIT).map(f => ({ fileId: f.fileId }))
}

export function buildInputs(state: BuildState, issueId: string) {
  const issue = state.issues.find(i => i.id === issueId)
  return { files: selectedFiles(issue?.files ?? []), sources: workSources(state, issueId) }
}

function limitNotes(documents: number, files: number) {
  const notes: string[] = []
  if (documents > LIMIT) notes.push(`Legan gets ${LIMIT} of ${documents} documents: this issue’s first, then its project’s, each by latest change.`)
  if (files > LIMIT) notes.push(`Legan gets ${LIMIT} of ${files} files, the ones attached last.`)
  return notes
}

export function buildSends(state: BuildState, issueId: string, inputs?: ReturnType<typeof buildInputs>) {
  const issue = state.issues.find(i => i.id === issueId && agentIssue(state, i)) ?? null
  const documents = workDocuments(state, issueId)
  const attachments = issue?.files ?? []
  const notes = limitNotes(documents.length, attachments.length)
  const docs = (inputs?.sources ?? selectedSources(documents, issueId)).map(id => state.documents.find(d => d.id === id)).filter((d): d is Doc => Boolean(d))
  const known = knownFiles(state.projects, state.issues)
  const files = (inputs?.files ?? selectedFiles(attachments)).map(({ fileId }) => ({ fileId, name: known.get(fileId)?.name ?? fileId, unread: null, image: known.get(fileId)?.text === 'none' }))
  if (!docs.length && !files.length) return null
  return { issue: issue && { id: issue.id, title: issue.title }, docs: docs.map(d => ({ id: d.id, title: d.title, kind: d.kind })), files, notes }
}
