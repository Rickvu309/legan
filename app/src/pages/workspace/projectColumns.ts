export const NAME_ROOM = 176
export const TABLE_INSET = 16
export const LIST_GIVES_WAY = ['labels', 'initiatives', 'teams', 'members', 'start', 'issues', 'target', 'lead', 'priority', 'status', 'health']
export const TABLE_GIVES_WAY = ['target', 'lead', 'progress', 'health']

export function fitColumns<C extends { key: string; width?: number | undefined }>(columns: C[], width: number | null | undefined, order: readonly string[], room = NAME_ROOM): C[] {
  if (!width) return columns
  const kept = new Set(columns.map(c => c.key))
  const taken = () => columns.reduce((sum, c) => sum + (c.key !== 'name' && kept.has(c.key) ? c.width ?? 0 : 0), 0)
  for (const key of order) {
    if (width - TABLE_INSET - taken() >= room) break
    kept.delete(key)
  }
  return columns.filter(c => kept.has(c.key))
}
