type Listener = () => void

export function createEditClaims() {
  const holders = new Map<string, unknown>()
  const listeners = new Set<Listener>()
  const changed = () => { for (const fn of listeners) fn() }
  return {
    claim(id: string, token: unknown): boolean {
      if (!holders.has(id)) {
        holders.set(id, token)
        changed()
      }
      return holders.get(id) === token
    },
    release(id: string, token: unknown): void {
      if (holders.get(id) !== token) return
      holders.delete(id)
      changed()
    },
    holder: (id: string): unknown => holders.get(id) ?? null,
    subscribe(fn: Listener) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

export const editClaims = createEditClaims()
