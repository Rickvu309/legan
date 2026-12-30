import { useRef } from 'react'
import { useStore } from '../../lib/store.ts'
import { besideOthers } from '../../lib/rights/rights.ts'
import { readableDocuments } from './access.ts'
import type { Doc, ProposedIssue, VersionChecks } from '../../../../shared/index.ts'

type SessionDocs = { documents?: readonly string[] | undefined; document?: string | null | undefined }

type DocRef = { id: string; title: string; kind?: string | undefined }

type Version = {
  document?: string | undefined
  n?: number | undefined
  run?: string | null | undefined
  applied?: boolean | undefined
  why?: string | null | undefined
  unchecked?: boolean | undefined
  checks?: VersionChecks | null | undefined
  proposals?: ProposedIssue[] | null | undefined
  reason?: string | undefined
  restoredFrom?: number | null | undefined
  by?: string | null | undefined
}

type Versions = readonly (Version | null | undefined)[] | null | undefined

type Numbered = Version & { n: number }

type RunDoc = {
  id: string
  title: string
  kind: 'deck' | 'document'
  n: number
  created: boolean
  applied: boolean
  why?: string
  unchecked?: true
  checks?: VersionChecks
  proposals?: ProposedIssue[]
  restored?: { from: number; by: string | null }
  used?: { by: string | null }
}

type RunWindow = { id: string; startedAt: string; endedAt?: string | undefined }

type StepActivity = { type: string; runId?: string | undefined; action?: { tool: string; state: string; label?: string | undefined } | undefined }

type LooseDoc = { id: string; title?: string | undefined; kind?: string | undefined; updatedBy?: string | undefined; updatedAt?: string | undefined; createdBy?: string | undefined }

type ShownDoc = { id: string; title?: string | undefined; kind?: string | undefined }

const isInteger = (value: unknown): value is number => Number.isInteger(value)

export const sessionDocumentIds = (session: SessionDocs | null | undefined): readonly string[] => (Array.isArray(session?.documents) && session.documents.length ? session.documents : session?.document ? [session.document] : [])

export function sessionDocuments<D extends { id: string }>(session: SessionDocs | null | undefined, documents: readonly D[]): D[] {
  const byId = new Map(documents.map(d => [d.id, d]))
  return [...new Set(sessionDocumentIds(session))].map(id => byId.get(id)).filter((d): d is D => Boolean(d))
}

export function runDocuments(docs: readonly DocRef[], versions: Versions): Map<string, RunDoc[]> {
  const byRun = new Map<string, RunDoc[]>()
  if (!docs.length || !Array.isArray(versions) || !versions.length) return byRun
  const byDocument = new Map<string, { versions: Numbered[]; restores: Numbered[] }>()
  for (const doc of docs) byDocument.set(doc.id, { versions: [], restores: [] })
  for (const v of versions) {
    const id = v?.document
    if (id === undefined) continue
    const history = byDocument.get(id)
    if (!history || !isInteger(v.n)) continue
    history.versions.push(v)
    if (v.reason === 'restore') history.restores.push(v)
  }
  for (const doc of docs) {
    const mine = byDocument.get(doc.id)!.versions
    for (const v of mine) {
      if (!v.run) continue
      const made: RunDoc = { id: doc.id, title: doc.title, kind: doc.kind === 'deck' ? 'deck' : 'document', n: v.n, created: v.n === 1, applied: v.applied !== false, ...(typeof v.why === 'string' && v.why.trim() && { why: v.why.trim() }), ...(v.unchecked && { unchecked: true }), ...(v.checks && { checks: v.checks }), ...(v.proposals?.length && { proposals: v.proposals }) }
      const list = byRun.get(v.run) ?? []
      const at = list.findIndex(x => x.id === doc.id)
      if (at < 0) list.push(made)
      else if (list[at]!.n < made.n) list[at] = { ...made, created: list[at]!.created || made.created }
      byRun.set(v.run, list)
    }
  }
  for (const list of byRun.values()) list.forEach((item, at) => {
    const restores = byDocument.get(item.id)!.restores
    if (!restores.length) return
    const restored = restoredOver(item, restores)
    if (restored) list[at] = { ...item, restored }
    const used = usedLater(item, restores)
    if (used) list[at] = { ...item, used }
  })
  return byRun
}

export function restoredOver(item: Pick<RunDoc, 'id' | 'applied' | 'n'>, versions: Versions): { from: number; by: string | null } | null {
  if (!item.applied || !Number.isInteger(item.n)) return null
  const last = (Array.isArray(versions) ? versions : [])
    .filter((v): v is Numbered => v?.document === item.id && v.reason === 'restore' && isInteger(v.n) && v.n > item.n)
    .reduce<Numbered | null>((a, b) => (a && a.n > b.n ? a : b), null)
  return last && isInteger(last.restoredFrom) && last.restoredFrom < item.n ? { from: last.restoredFrom, by: last.by ?? null } : null
}

export function usedLater(item: Pick<RunDoc, 'id' | 'applied' | 'n'>, versions: Versions): { by: string | null } | null {
  if (item.applied || !Number.isInteger(item.n)) return null
  const use = (Array.isArray(versions) ? versions : [])
    .filter((v): v is Numbered => v?.document === item.id && v.reason === 'restore' && v.restoredFrom === item.n && isInteger(v.n) && v.n > item.n)
    .reduce<Numbered | null>((a, b) => (a && a.n < b.n ? a : b), null)
  return use ? { by: use.by ?? null } : null
}

const AGENT = 'legan'
const DID: Partial<Record<string, string>> = { Write: 'Created', Edit: 'Updated', MultiEdit: 'Updated', file_change: 'Updated', Read: 'Read' }
const during = (run: RunWindow, at: string | undefined): boolean => {
  const t = Date.parse(at ?? '')
  return Number.isFinite(t) && Date.parse(run.startedAt) <= t && (!run.endedAt || t <= Date.parse(run.endedAt))
}

function untoldIn(versions: Versions): (doc: LooseDoc) => boolean {
  const told = new Set<string | undefined>()
  const untold = new Set<string | undefined>()
  for (const v of versions ?? []) {
    if (v?.run) told.add(v.document)
    else if (v?.reason === 'agent' || v?.reason === 'agent_not_applied') untold.add(v.document)
  }
  return doc => untold.has(doc.id) || (doc.createdBy === AGENT && !told.has(doc.id))
}

export function unversionedDocuments(docs: readonly LooseDoc[], session: { runs?: readonly RunWindow[] | undefined; activities?: readonly StepActivity[] | undefined } | null | undefined, versions?: Versions, isBeside = besideOthers()) {
  const isUntold = isBeside ? untoldIn(versions) : () => false
  const runs = Array.isArray(session?.runs) ? session.runs : []
  const ran = new Set<string | undefined>(runs.map(r => r.id))
  const byRun = new Map<string, { id: string; title: string | undefined; kind: 'deck' | 'document'; did: string | undefined }[]>()
  const loose: { id: string; title: string | undefined; kind: 'deck' | 'document'; did: string | undefined }[] = []
  for (const doc of docs) {
    const name = doc.title?.trim().toLowerCase()
    const steps = name ? (session?.activities ?? []).filter(a => a.type === 'action' && ran.has(a.runId) && DID[a.action?.tool ?? ''] && a.action!.state !== 'failed' && a.action!.label?.toLowerCase().includes(name)) : []
    const step = steps.findLast(a => DID[a.action!.tool] !== 'Read') ?? steps[0]
    const touched = !step && doc.updatedBy === AGENT && runs.find(r => during(r, doc.updatedAt))
    const run = step ? step.runId : touched ? touched.id : runs[0]?.id
    const did = step ? DID[step.action!.tool] : touched ? (doc.createdBy === AGENT && touched === runs[0] ? 'Created' : 'Updated') : isUntold(doc) ? undefined : 'Linked'
    const item = { id: doc.id, title: doc.title, kind: doc.kind === 'deck' ? 'deck' as const : 'document' as const, did }
    if (run) byRun.set(run, [...(byRun.get(run) ?? []), item])
    else loose.push(item)
  }
  return { byRun, loose }
}

const sameDocs = (a: readonly ShownDoc[], b: readonly ShownDoc[]): boolean => a.length === b.length && a.every((d, i) => d.id === b[i]!.id && d.title === b[i]!.title && d.kind === b[i]!.kind)

export function useSessionDocuments(session: SessionDocs | null | undefined): Doc[] {
  const last = useRef<Doc[]>([])
  return useStore(s => {
    const next = readableDocuments(sessionDocuments(session, s.documents), s.session.me)
    if (sameDocs(next, last.current)) return last.current
    last.current = next
    return next
  })
}
