import { useRef } from 'react'
import { useStore } from '../../lib/store.ts'

export const sessionDocumentIds = session => (Array.isArray(session?.documents) && session.documents.length ? session.documents : session?.document ? [session.document] : [])

export function sessionDocuments(session, documents) {
  const byId = new Map(documents.map(d => [d.id, d]))
  return [...new Set(sessionDocumentIds(session))].map(id => byId.get(id)).filter(Boolean)
}

export function runDocuments(docs, versions) {
  const byRun = new Map()
  for (const doc of docs) {
    const mine = (Array.isArray(versions) ? versions : []).filter(v => v?.document === doc.id && Number.isInteger(v.n))
    const first = Math.min(...mine.map(v => v.n))
    for (const v of mine) {
      if (!v.run) continue
      const made = { id: doc.id, title: doc.title, kind: doc.kind === 'deck' ? 'deck' : 'document', n: v.n, created: v.n === first, applied: v.applied !== false, ...(typeof v.why === 'string' && v.why.trim() && { why: v.why.trim() }) }
      const list = byRun.get(v.run) ?? []
      const at = list.findIndex(x => x.id === doc.id)
      if (at < 0) list.push(made)
      else if (list[at].n < made.n) list[at] = { ...made, created: list[at].created || made.created }
      byRun.set(v.run, list)
    }
  }
  for (const list of byRun.values()) list.forEach((item, at) => {
    const restored = restoredOver(item, versions)
    if (restored) list[at] = { ...item, restored }
    const used = usedLater(item, versions)
    if (used) list[at] = { ...item, used }
  })
  return byRun
}

export function restoredOver(item, versions) {
  if (!item.applied || !Number.isInteger(item.n)) return null
  const last = (Array.isArray(versions) ? versions : [])
    .filter(v => v?.document === item.id && v.reason === 'restore' && Number.isInteger(v.n) && v.n > item.n)
    .reduce((a, b) => (a && a.n > b.n ? a : b), null)
  return last && Number.isInteger(last.restoredFrom) && last.restoredFrom < item.n ? { from: last.restoredFrom, by: last.by ?? null } : null
}

export function usedLater(item, versions) {
  if (item.applied || !Number.isInteger(item.n)) return null
  const use = (Array.isArray(versions) ? versions : [])
    .filter(v => v?.document === item.id && v.reason === 'restore' && v.restoredFrom === item.n && Number.isInteger(v.n) && v.n > item.n)
    .reduce((a, b) => (a && a.n < b.n ? a : b), null)
  return use ? { by: use.by ?? null } : null
}

const AGENT = 'legan'
const DID = { Write: 'Created', Edit: 'Updated', MultiEdit: 'Updated', file_change: 'Updated', Read: 'Read' }
const during = (run, at) => {
  const t = Date.parse(at)
  return Number.isFinite(t) && Date.parse(run.startedAt) <= t && (!run.endedAt || t <= Date.parse(run.endedAt))
}

export function unversionedDocuments(docs, session) {
  const runs = Array.isArray(session?.runs) ? session.runs : []
  const ran = new Set(runs.map(r => r.id))
  const byRun = new Map()
  const loose = []
  for (const doc of docs) {
    const name = doc.title?.trim().toLowerCase()
    const steps = name ? (session?.activities ?? []).filter(a => a.type === 'action' && ran.has(a.runId) && DID[a.action?.tool] && a.action.state !== 'error' && a.action.label?.toLowerCase().includes(name)) : []
    const step = steps.findLast(a => DID[a.action.tool] !== 'Read') ?? steps[0]
    const touched = !step && doc.updatedBy === AGENT && runs.find(r => during(r, doc.updatedAt))
    const run = step ? step.runId : touched ? touched.id : runs[0]?.id
    const did = step ? DID[step.action.tool] : touched ? (doc.createdBy === AGENT && touched === runs[0] ? 'Created' : 'Updated') : 'Linked'
    const item = { id: doc.id, title: doc.title, kind: doc.kind === 'deck' ? 'deck' : 'document', did }
    if (run) byRun.set(run, [...(byRun.get(run) ?? []), item])
    else loose.push(item)
  }
  return { byRun, loose }
}

const sameDocs = (a, b) => a.length === b.length && a.every((d, i) => d.id === b[i].id && d.title === b[i].title && d.kind === b[i].kind)

export function useSessionDocuments(session) {
  const last = useRef([])
  return useStore(s => {
    const next = sessionDocuments(session, s.documents)
    if (sameDocs(next, last.current)) return last.current
    last.current = next
    return next
  })
}
