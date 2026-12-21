import type { AppSaveState, DocumentShownState } from '../saveState.ts'

export { showSaveState } from '../saveState.ts'

type FakeDocument = { state?: DocumentShownState['document']; error?: unknown }

type FakeState = { online?: boolean; waiting?: number; documents?: Record<string, FakeDocument> }

export function fakeSaveState({ online = true, waiting = 0, documents = {} }: FakeState = {}) {
  const listeners = new Set<() => void>()
  let app: AppSaveState = Object.freeze({ online, waiting })
  let byId = documents
  let shown = new Map<string, DocumentShownState>()
  return {
    app: () => app,
    document(id: string) {
      if (!shown.has(id)) shown.set(id, Object.freeze({ ...app, document: byId[id]?.state ?? 'saved', error: byId[id]?.error ?? null }))
      return shown.get(id)!
    },
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    set(next: FakeState) {
      app = Object.freeze({ online: next.online ?? app.online, waiting: next.waiting ?? app.waiting })
      byId = next.documents ?? byId
      shown = new Map()
      for (const fn of [...listeners]) fn()
    },
  }
}
