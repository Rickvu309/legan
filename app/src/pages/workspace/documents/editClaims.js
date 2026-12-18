export function createEditClaims() {
  const holders = new Map()
  const listeners = new Set()
  const changed = () => { for (const fn of listeners) fn() }
  return {
    claim(id, token) {
      if (!holders.has(id)) {
        holders.set(id, token)
        changed()
      }
      return holders.get(id) === token
    },
    release(id, token) {
      if (holders.get(id) !== token) return
      holders.delete(id)
      changed()
    },
    holder: id => holders.get(id) ?? null,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

export const editClaims = createEditClaims()
