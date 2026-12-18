import { useRef } from 'react'
import { useStore } from '../../lib/store.js'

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
      const made = { id: doc.id, title: doc.title, kind: doc.kind === 'deck' ? 'deck' : 'document', n: v.n, created: v.n === first, applied: v.applied !== false }
      const list = byRun.get(v.run) ?? []
      const at = list.findIndex(x => x.id === doc.id)
      if (at < 0) list.push(made)
      else if (list[at].n < made.n) list[at] = { ...made, created: list[at].created || made.created }
      byRun.set(v.run, list)
    }
  }
  return byRun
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
