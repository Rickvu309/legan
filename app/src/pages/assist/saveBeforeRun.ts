import type { AgentSession, Doc } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

export type Saved = { status?: string; version?: { n?: number } } | null | undefined

export type SaveDocument = (id: string) => Promise<Saved> | null

type Named = Pick<Doc, 'id' | 'title'>

const unsaved = (doc: Named, message: string): Error => Object.assign(new Error(message), { code: 'document_unsaved', documentId: doc.id })
const named = (doc: Named): string => `“${doc.title?.trim() || 'Untitled'}”`

export function saveAll(docs: readonly Named[], save: SaveDocument): Promise<unknown> | null {
  const saves = docs.flatMap(doc => save(doc.id)?.then(
    result => { if (result?.status === 'conflict') throw unsaved(doc, `Your edits to ${named(doc)} were kept as version ${result.version?.n ?? 'a new version'}.`) },
    error => { throw error?.network || error?.code === 'still_checking' ? error : unsaved(doc, `Your edits to ${named(doc)} weren’t saved.`) },
  ) ?? [])
  return saves.length ? Promise.all(saves) : null
}

type Asked = { issueId?: string | null | undefined; documentId?: string | null | undefined; projectId?: string | null | undefined; sources?: readonly string[] | undefined }

type Known = Pick<AppState, 'documents' | 'issues' | 'projects'>

type Before = Pick<AgentSession, 'issue' | 'document' | 'project' | 'documents' | 'sources'>

export type Change = { collection: string; id: string | null; title: string }

export function readByRun(state: Known, asked: Asked, session: Before | null = null): { documents: Doc[]; changes: Change[] } {
  const issue = state.issues.find(i => i.id === (asked.issueId ?? session?.issue))
  const listed = new Set([...(asked.sources ?? []), ...(session?.sources ?? [])])
  const documents = new Set([asked.documentId, issue?.document, session?.document, ...(session?.documents ?? []), ...listed])
  const issues = state.issues.filter(i => i === issue || listed.has(i.id))
  const project = state.projects.find(p => p.id === (issue?.project ?? asked.projectId ?? session?.project))
  return {
    documents: state.documents.filter(d => documents.has(d.id)),
    changes: [
      ...issues.map(i => ({ collection: 'issues', id: i.id, title: `“${i.title?.trim() || i.id}”` })),
      ...(project ? [{ collection: 'projects', id: project.id, title: `“${project.name?.trim() || 'Untitled'}”` }] : []),
      { collection: 'documentTemplates', id: null, title: 'your document templates' },
      { collection: 'documentGuidelines', id: null, title: 'your document guidelines' },
    ],
  }
}

export function landAll(changes: readonly Change[], landing: (collection: string, id: string | null) => Promise<boolean> | null | undefined): Promise<unknown> | null {
  const waits = changes.flatMap(change => landing(change.collection, change.id)?.then(applied => {
    if (!applied) throw Object.assign(new Error(`Your edits to ${change.title} weren’t saved.`), { code: 'document_unsaved' })
  }) ?? [])
  return waits.length ? Promise.all(waits) : null
}

export function unnumbered(asks: AppState['askedChanges'], { issueId, sources = [] }: Asked): Error | null {
  const [ask] = (asks ?? []).filter(one => one.collection === 'issues' && one.kind === 'taken' && [issueId, ...sources].some(id => id && [one.record, ...one.stays?.issues ?? []].includes(id)))
  return ask ? Object.assign(new Error(`“${String(ask.mine['title'] ?? '').trim() || 'Untitled'}” wasn’t saved. Review it, then try again.`), { code: 'issue_unsaved' }) : null
}

export const both = (a: Promise<unknown> | null, b: Promise<unknown> | null): Promise<unknown> | null => a && b ? Promise.all([a, b]) : a ?? b

export type Trip = { left: boolean; cancelled: boolean; cancel: () => void; stopped: Promise<never> }

export function newTrip(): Trip {
  let stop!: (reason: Error) => void
  const stopped = new Promise<never>((_, reject) => { stop = reject })
  stopped.catch(() => {})
  const trip: Trip = { left: false, cancelled: false, stopped, cancel: () => { trip.cancelled = true; stop(new Error('Stopped before it was sent.')) } }
  return trip
}

export const runAfter = <T>(saving: () => Promise<unknown> | null, call: () => Promise<T>, trip: Trip = newTrip()) => (): Promise<T> => {
  const leave = () => {
    if (trip.cancelled) return trip.stopped
    trip.left = true
    return call()
  }
  const saves = saving()
  return saves ? Promise.race([saves.then(leave), trip.stopped]) : leave()
}
