import type { Project } from '../../../../../shared/index.ts'

const ids = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== 'home' && id !== 'settings'))] : []

export function moduleOrder<T extends { id: string; group?: string }>(modules: readonly T[], settings: Project['factoryModules']) {
  const slots = modules.filter(one => one.id !== 'home' && one.id !== 'settings')
  const known = new Map(slots.map(one => [one.id, one]))
  const order = ids(settings?.order)
  const hidden = ids(settings?.hidden)
  const movable = [...new Set([...order, ...known.keys()])].flatMap(id => known.get(id) ?? [])
  const off = new Set(hidden.filter(id => order.includes(id) && known.has(id)))
  const ordered = modules.map(one => {
    const index = slots.indexOf(one)
    if (index < 0) return one
    const item = movable[index]!
    return item.group === one.group ? item : { ...item, group: one.group }
  })
  const visible = ordered.filter(one => !off.has(one.id))
  const save = (next: string[], hide: string[]) => {
    let at = 0
    const merged = order.map(id => known.has(id) ? next[at++]! : id)
    return { order: [...merged, ...next.slice(at)], hidden: [...hidden.filter(id => !known.has(id)), ...hide] }
  }
  return { movable, visible, ordered, off, save }
}
