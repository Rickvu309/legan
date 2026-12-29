type Moment = {
  fresh: readonly string[]
  waiting: readonly string[]
  ids: readonly string[]
  closed: boolean
  visible: boolean
  reading: boolean
  writing: boolean
}

const TEXT = 'textarea, input:not([type=checkbox], [type=radio]), [contenteditable]:not([contenteditable=false])'

export function isWriting(field: Element | null): boolean {
  if (!field?.matches(TEXT)) return false
  return Boolean(('value' in field ? String(field.value) : field.textContent ?? '').trim())
}

export function arrive({ fresh, waiting, ids, closed, visible, reading, writing }: Moment): { open: string | null; waiting: readonly string[] } {
  if (closed) return { open: null, waiting: [] }
  if (!visible) return { open: null, waiting: [...waiting, ...fresh] }
  if (fresh.length) return { open: fresh.at(-1)!, waiting: [] }
  const newest = waiting.findLast(id => ids.includes(id))
  if (!newest || reading) return { open: null, waiting: [] }
  return writing ? { open: null, waiting } : { open: newest, waiting: [] }
}
