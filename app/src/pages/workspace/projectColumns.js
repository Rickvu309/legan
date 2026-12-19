export const NAME_ROOM = 176
export const TABLE_INSET = 16
export const LIST_GIVES_WAY = ['labels', 'initiatives', 'teams', 'members', 'start', 'issues', 'target', 'lead', 'priority', 'status', 'health']
export const TABLE_GIVES_WAY = ['target', 'lead', 'progress', 'health']

export function fitColumns(columns, width, order, room = NAME_ROOM) {
  if (!width) return columns
  const kept = new Set(columns.map(c => c.key))
  const taken = () => columns.reduce((sum, c) => sum + (c.key !== 'name' && kept.has(c.key) ? c.width ?? 0 : 0), 0)
  for (const key of order) {
    if (width - TABLE_INSET - taken() >= room) break
    kept.delete(key)
  }
  return columns.filter(c => kept.has(c.key))
}
