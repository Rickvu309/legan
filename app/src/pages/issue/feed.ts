import type { ActivityItem } from '../../../../shared/index.ts'

export function showsActivity(item: ActivityItem, sessions: ReadonlySet<string | undefined>, started: ReadonlySet<string | undefined>): boolean {
  if (item.kind === 'session') return !started.has(item.session)
  if (item.kind !== 'comment' || !item.session || !sessions.has(item.session)) return true
  return !!item.replies?.length || Object.values(item.reactions ?? {}).some(people => people.length > 0)
}
