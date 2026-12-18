const open = new Set()

export function holdEdits(entry) {
  open.add(entry)
  return () => open.delete(entry)
}

export function flushOpenEdits(ids) {
  const wanted = new Set(ids.filter(Boolean))
  for (const entry of [...open]) if (wanted.has(entry.id())) entry.flush()
}
