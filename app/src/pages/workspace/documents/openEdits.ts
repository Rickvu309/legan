type OpenEdit = { id: () => string | null | undefined; flush: () => void; settled?: () => Promise<unknown> }

const open = new Set<OpenEdit>()

export function holdEdits(entry: OpenEdit) {
  open.add(entry)
  return () => open.delete(entry)
}

export function flushOpenEdits(ids: readonly (string | null | undefined)[]): void {
  const wanted = new Set(ids.filter(Boolean))
  for (const entry of [...open]) if (wanted.has(entry.id())) entry.flush()
}

export function askBeforeClosing(unsaved: () => boolean) {
  const ask = (event: BeforeUnloadEvent) => { if (unsaved()) event.preventDefault() }
  addEventListener('beforeunload', ask)
  return () => removeEventListener('beforeunload', ask)
}

export async function settleOpenEdits(id: string) {
  flushOpenEdits([id])
  await Promise.all([...open].filter(entry => entry.id() === id).map(entry => entry.settled?.()))
}
