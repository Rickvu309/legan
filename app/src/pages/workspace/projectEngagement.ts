import type { Doc, Issue, Project, ProjectFile } from '../../../../shared/index.ts'
import { fileNote } from '../../lib/files/files.ts'
import { dv } from './kit/dates.ts'

export type Source = { kind: 'doc'; doc: Doc } | { kind: 'file'; file: ProjectFile }

export type Engagement = {
  deliverables: Doc[]
  work: Issue[]
  sources: Source[]
  reads: number
}

export type Access = { canSee: (d: Doc) => boolean; agentReads: (d: Doc) => boolean }

export const WORK_ROWS = 5
export const LINK_ROWS = 6

const OPEN_ORDER = ['triage', 'in-review', 'in-progress', 'todo', 'backlog']
const readable = (f: ProjectFile): boolean => f.usedByLegan && fileNote(f)?.tone !== 'error' && (f.text !== 'none' || f.kind === 'img')
const due = (i: Issue): number => dv(i.dueDate || i.due) || Infinity

export function engagement(p: Pick<Project, 'id' | 'resources' | 'files'>, documents: readonly Doc[], issues: readonly Issue[], { canSee, agentReads }: Access): Engagement {
  const linked = p.resources ?? []
  const own = documents.filter(d => !d.sample)
  const byId = new Map(own.map(d => [d.id, d]))
  const docs = linked.map(id => byId.get(id)).filter(d => d !== undefined)
  const files = [...p.files ?? []].sort((a, b) => Number(!!fileNote(a)) - Number(!!fileNote(b)))
  return {
    deliverables: own.filter(d => d.project === p.id && !linked.includes(d.id) && canSee(d)),
    work: issues
      .filter(i => i.project === p.id && !i.parent && OPEN_ORDER.includes(i.status))
      .sort((a, b) => OPEN_ORDER.indexOf(a.status) - OPEN_ORDER.indexOf(b.status) || due(a) - due(b)),
    sources: [...docs.map((doc): Source => ({ kind: 'doc', doc })), ...files.map((file): Source => ({ kind: 'file', file }))],
    reads: docs.filter(agentReads).length + files.filter(readable).length,
  }
}
