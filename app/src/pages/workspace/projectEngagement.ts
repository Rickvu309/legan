import type { Doc, Issue, Project, ProjectFile } from '../../../../shared/index.ts'
import type { actions } from '../../shell/actions.ts'
import { fileNote } from '../../lib/files/files.ts'
import { besideOthers } from '../../lib/rights/rights.ts'
import { dv } from './kit/dates.ts'

export type Source = { kind: 'doc'; doc: Doc } | { kind: 'file'; file: ProjectFile }

export type Result = ReturnType<NonNullable<typeof actions.resultsOf>>[number]

export type Deliverable = { kind: 'doc'; doc: Doc; says: string[] } | { kind: 'file'; file: Result }

export type Engagement = {
  deliverables: Deliverable[]
  work: Issue[]
  sources: Source[]
  reads: number | null
}

export type SourceText = ReadonlyMap<string, Pick<ProjectFile, 'text' | 'lineCount' | 'truncated' | 'damaged'>>
export type Access = { current?: SourceText; canSee: (d: Doc) => boolean; agentReads: (d: Doc) => boolean }

export const WORK_ROWS = 5
export const LINK_ROWS = 6

const OPEN_ORDER = ['triage', 'in-review', 'in-progress', 'todo', 'backlog']
const readable = (f: ProjectFile): boolean => f.usedByLegan && f.text !== 'waiting' && fileNote(f)?.tone !== 'error' && (f.text !== 'none' || f.kind === 'img')
const isUntold = (f: ProjectFile): boolean => f.usedByLegan && f.kind !== 'img' && f.text === undefined
const due = (i: Issue): number => dv(i.dueDate || i.due) || Infinity

const editedAt = (d: Doc): number => d.touched || Date.parse(d.updatedAt ?? d.createdAt ?? '') || 0

function delivered(docs: readonly Doc[], results: readonly Result[]): Deliverable[] {
  const says = new Map(results.map(result => [result.id, result.says]))
  const files = results.filter(result => result.kind === 'file')
  const list: Deliverable[] = []
  for (const doc of docs) {
    while (files[0] && Date.parse(files[0].at) > editedAt(doc)) list.push({ kind: 'file', file: files.shift()! })
    list.push({ kind: 'doc', doc, says: says.get(doc.id) ?? [] })
  }
  return [...list, ...files.map((file): Deliverable => ({ kind: 'file', file }))]
}

export function engagement(p: Pick<Project, 'id' | 'resources' | 'files'>, documents: readonly Doc[], issues: readonly Issue[], { canSee, agentReads, current }: Access, results: readonly Result[] = [], isBeside = besideOthers()): Engagement {
  const linked = p.resources ?? []
  const made = new Set(results.map(result => result.id))
  const own = documents.filter(d => !d.sample)
  const byId = new Map(own.map(d => [d.id, d]))
  const docs = linked.map(id => byId.get(id)).filter(d => d !== undefined)
  const files = (p.files ?? []).map(file => {
    const read = file.text === 'waiting' && file.fileId ? current?.get(file.fileId) : null
    return read ? { ...file, ...read } : file
  }).sort((a, b) => Number(!!fileNote(a)) - Number(!!fileNote(b)))
  return {
    deliverables: delivered(own.filter(d => (d.project === p.id || made.has(d.id)) && !linked.includes(d.id) && canSee(d)), results),
    work: issues
      .filter(i => i.project === p.id && !i.parent && OPEN_ORDER.includes(i.status))
      .sort((a, b) => OPEN_ORDER.indexOf(a.status) - OPEN_ORDER.indexOf(b.status) || due(a) - due(b)),
    sources: [...docs.map((doc): Source => ({ kind: 'doc', doc })), ...files.map((file): Source => ({ kind: 'file', file }))],
    reads: isBeside && files.some(isUntold) ? null : docs.filter(agentReads).length + files.filter(readable).length,
  }
}
