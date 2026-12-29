import { getState, subscribe, type AppState } from '../store.ts'

export function pendingUndos<T>() {
  const pending = new Set<{ item: T }>()
  let owner: AppState['session'] | undefined

  function checkOwner(): void {
    const current = getState().session
    if (current?.me !== owner?.me || current?.workspace !== owner?.workspace || current?.signedIn !== owner?.signedIn) pending.clear()
    owner = current
  }

  subscribe(checkOwner)

  function keep(item: T, restore: (item: T) => void): () => void {
    checkOwner()
    const entry = { item }
    pending.add(entry)
    return () => {
      checkOwner()
      if (pending.delete(entry)) restore(item)
    }
  }

  function cancel(matches: (item: T) => boolean): void {
    for (const entry of pending) if (matches(entry.item)) pending.delete(entry)
  }

  return { keep, cancel }
}
