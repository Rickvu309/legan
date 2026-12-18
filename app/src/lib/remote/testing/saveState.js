export { showSaveState } from '../saveState.js'

export function fakeSaveState({ online = true, waiting = 0, documents = {} } = {}) {
  const listeners = new Set()
  let app = Object.freeze({ online, waiting })
  let byId = documents
  let shown = new Map()
  return {
    app: () => app,
    document(id) {
      if (!shown.has(id)) shown.set(id, Object.freeze({ ...app, document: byId[id]?.state ?? 'saved', error: byId[id]?.error ?? null }))
      return shown.get(id)
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    set(next) {
      app = Object.freeze({ online: next.online ?? app.online, waiting: next.waiting ?? app.waiting })
      byId = next.documents ?? byId
      shown = new Map()
      for (const fn of [...listeners]) fn()
    },
  }
}
