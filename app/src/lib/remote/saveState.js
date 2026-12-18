import { useCallback, useSyncExternalStore } from 'react'

const ALL_SAVED = Object.freeze({ online: true, waiting: 0 })
const DOCUMENT_SAVED = Object.freeze({ ...ALL_SAVED, document: 'saved', error: null })
const nothingToHear = () => () => {}

const idle = {
  app: () => ALL_SAVED,
  document: () => DOCUMENT_SAVED,
  subscribe: nothingToHear,
}

const sameApp = (a, b) => a.online === b.online && a.waiting === b.waiting
const sameDocument = (a, b) => sameApp(a, b) && a.document === b.document && a.error === b.error

export function createSaveState({ client, saver, browser = globalThis }) {
  const listeners = new Set()
  const documents = new Map()
  let app = ALL_SAVED

  const connected = () => browser?.navigator?.onLine !== false
  const readApp = () => ({
    online: connected() && !client.unreachable && !saver.unreachable(),
    waiting: client.pendingCount() + saver.unsaved(),
  })

  function refresh() {
    const next = readApp()
    if (!sameApp(next, app)) app = Object.freeze(next)
    for (const [id, kept] of documents) {
      const fresh = { ...app, document: saver.state(id).state, error: saver.state(id).error }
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
    document(id) {
      const kept = documents.get(id)
      if (kept) return kept
      const { state, error } = saver.state(id)
      const fresh = Object.freeze({ ...app, document: state, error })
      documents.set(id, fresh)
      return fresh
    },
    subscribe(fn) {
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

let source = idle

export function showSaveState(next) {
  const before = source
  source = next ?? idle
  return () => {
    source = before
  }
}

export const currentSaveState = () => source.app()

export function useSaveState(documentId) {
  const shown = source
  const read = useCallback(() => (documentId ? shown.document(documentId) : shown.app()), [shown, documentId])
  return useSyncExternalStore(shown.subscribe, read, read)
}
