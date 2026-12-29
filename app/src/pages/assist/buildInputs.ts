import { agentDocument, agentIssue, writtenAt } from './access.ts'
import type { Doc, Issue } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

type BuildState = Parameters<typeof agentDocument>[0] & Pick<AppState, 'issues' | 'documents'>

const LIMIT = 50

type DraftInputs = Pick<Issue, 'project' | 'files'>

function workDocuments(state: BuildState, issueId: string | null, projectId?: string | null): Doc[] {
  const project = projectId ? state.projects.find(p => p.id === projectId) : null
  if (!issueId && !project) return []
  const resources = new Set(project?.resources)
  const ofWork = (d: Doc): boolean => (!!issueId && d.issue === issueId) || (!!project && (d.project === project.id || resources.has(d.id)))
  return state.documents.filter(d => ofWork(d) && agentDocument(state, d))
}

function selectedSources(documents: Doc[], issueId: string | null) {
  if (documents.length <= LIMIT) return documents.map(d => d.id)
  return documents.toSorted((a, b) =>
    (issueId ? Number(b.issue === issueId) - Number(a.issue === issueId) : 0) || writtenAt(b, true) - writtenAt(a, true)
  ).slice(0, LIMIT).map(d => d.id)
}

export function workSources(state: BuildState, issueId: string): string[] {
  const issue = state.issues.find(i => i.id === issueId)
  return issue ? selectedSources(workDocuments(state, issueId, issue.project), issueId) : []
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

export function buildSends(state: BuildState, target: string | DraftInputs, inputs?: ReturnType<typeof buildInputs>) {
  const issue = typeof target === 'string' ? state.issues.find(i => i.id === target && agentIssue(state, i)) ?? null : null
  const work = typeof target === 'string' ? issue : target
  if (!work) return null
  const issueId = issue?.id ?? null
  const documents = workDocuments(state, issueId, work.project)
  const attachments = work.files ?? []
  const notes = limitNotes(documents.length, attachments.length)
  const eligible = new Map(documents.map(doc => [doc.id, doc]))
  const docs = (inputs?.sources ?? selectedSources(documents, issueId)).map(id => eligible.get(id)).filter((d): d is Doc => Boolean(d))
  const known = new Map(attachments.map(f => [f.fileId, f]))
  const files = (inputs?.files ?? selectedFiles(attachments)).map(({ fileId }) => ({ fileId, name: known.get(fileId)?.name ?? fileId, unread: null, image: known.get(fileId)?.text === 'none' }))
  if (!docs.length && !files.length) return null
  return { issue: issue && { id: issue.id, title: issue.title }, docs: docs.map(d => ({ id: d.id, title: d.title, kind: d.kind })), files, notes }
}

type StartInputs = { includeIssueInputs?: boolean; issue?: string | null; sources?: string[]; files?: unknown[]; tool?: unknown; factory?: unknown }

export function issueInputs(state: BuildState, start: StartInputs) {
  if (start.includeIssueInputs && start.issue && !start.tool && !start.factory && start.sources === undefined && start.files === undefined) return buildInputs(state, start.issue)
  return { sources: start.sources ?? [], files: start.files ?? [] }
}

export function assigneeInputs(state: BuildState, ids: readonly string[]) {
  const fileIds = new Set<string>()
  const documentIds = new Set<string>()
  for (const id of ids) {
    const inputs = buildInputs(state, id)
    for (const { fileId } of inputs.files) fileIds.add(fileId)
    for (const source of inputs.sources) documentIds.add(source)
  }
  const files = fileIds.size
  const documents = documentIds.size
  const counts = [
    files && (files === 1 ? '1 file' : files + ' files'),
    documents && (documents === 1 ? '1 document' : documents + ' documents'),
  ].filter(Boolean).join(', ')
  return counts && ids.length > 1 ? counts + ' in all' : counts
}
