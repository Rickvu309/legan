import { useCallback, useSyncExternalStore } from 'react'
import type { DocumentSaveState } from './documents.ts'

export type AppSaveState = Readonly<{ online: boolean; waiting: number }>

export type DocumentShownState = Readonly<{ online: boolean; waiting: number; document: DocumentSaveState['state']; error: unknown }>

export type SaveStateSource = {
  app(): AppSaveState
  document(id: string): DocumentShownState
  subscribe(fn: () => void): () => unknown
}

export type SaveStateClient = {
  readonly unreachable: boolean
  pendingCount(): number
  onStatus(fn: () => void): () => unknown
  onQueue(fn: () => void): () => unknown
}

export type SaveStateSaver = {
  unreachable(): boolean
  unsaved(): number
  state(id: string): DocumentSaveState
  onChange(fn: () => void): () => unknown
}

export type SaveStateBrowser = {
  navigator?: { onLine?: boolean } | undefined
  addEventListener?(type: string, fn: () => void): void
  removeEventListener?(type: string, fn: () => void): void
}

const ALL_SAVED: AppSaveState = Object.freeze({ online: true, waiting: 0 })
const DOCUMENT_SAVED: DocumentShownState = Object.freeze({ ...ALL_SAVED, document: 'saved', error: null })
const nothingToHear = () => () => {}

const idle: SaveStateSource = {
  app: () => ALL_SAVED,
  document: () => DOCUMENT_SAVED,
  subscribe: nothingToHear,
}

const sameApp = (a: AppSaveState, b: AppSaveState) => a.online === b.online && a.waiting === b.waiting
const sameDocument = (a: DocumentShownState, b: DocumentShownState) => sameApp(a, b) && a.document === b.document && a.error === b.error

export type SaveStateOptions = { client: SaveStateClient; saver: SaveStateSaver; browser?: SaveStateBrowser | null | undefined }

export function createSaveState({ client, saver, browser = globalThis }: SaveStateOptions) {
  const listeners = new Set<() => void>()
  const documents = new Map<string, DocumentShownState>()
  let app = ALL_SAVED

  const connected = () => browser?.navigator?.onLine !== false
  const readApp = (): AppSaveState => ({
    online: connected() && !client.unreachable && !saver.unreachable(),
    waiting: client.pendingCount() + saver.unsaved(),
  })

  function refresh() {
    const next = readApp()
    if (!sameApp(next, app)) app = Object.freeze(next)
    for (const [id, kept] of documents) {
      const fresh: DocumentShownState = { ...app, document: saver.state(id).state, error: saver.state(id).error }
      if (!sameDocument(fresh, kept)) documents.set(id, Object.freeze(fresh))
    }
    for (const fn of [...listeners]) fn()
  }

  const offs = [client.onStatus(refresh), client.onQueue(refresh), saver.onChange(refresh)]
  browser?.addEventListener?.('online', refresh)
  browser?.addEventListener?.('offline', refresh)
  app = Object.freeze(readApp())

  return {
    app: () => app,
    document(id: string) {
      const kept = documents.get(id)
      if (kept) return kept
      const { state, error } = saver.state(id)
      const fresh: DocumentShownState = Object.freeze({ ...app, document: state, error })
      documents.set(id, fresh)
      return fresh
    },
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    stop() {
      for (const off of offs) off()
      browser?.removeEventListener?.('online', refresh)
      browser?.removeEventListener?.('offline', refresh)
      listeners.clear()
    },
  }
}

let source: SaveStateSource = idle

export function showSaveState(next: SaveStateSource | null | undefined) {
  const before = source
  source = next ?? idle
  return () => {
    source = before
  }
}

export const currentSaveState = () => source.app()

export function useSaveState(documentId?: string | null): AppSaveState | DocumentShownState {
  const shown = source
  const read = useCallback(() => (documentId ? shown.document(documentId) : shown.app()), [shown, documentId])
  return useSyncExternalStore(shown.subscribe, read, read)
}
