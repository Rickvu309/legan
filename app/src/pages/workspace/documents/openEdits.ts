type OpenEdit = { id: () => string | null | undefined; flush: () => void }

const open = new Set<OpenEdit>()

export function holdEdits(entry: OpenEdit) {
  open.add(entry)
  return () => open.delete(entry)
}

export function flushOpenEdits(ids: readonly (string | null | undefined)[]): void {
  const wanted = new Set(ids.filter(Boolean))
  for (const entry of [...open]) if (wanted.has(entry.id())) entry.flush()
}
