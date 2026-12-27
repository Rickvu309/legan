import { slugText } from '../../../lib/address.ts'

export function sortBy<T>(list: T[], sort: { key: string; dir: string }, getters: Record<string, ((item: T) => unknown) | undefined>): T[] {
  const get = getters[sort.key]
  if (!get) return list
  const m = sort.dir === 'desc' ? -1 : 1
  return [...list].sort((a, b) => {
    const x = get(a), y = get(b)
    return m * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)))
  })
}

export const slug = (s: string, taken: string[] = []) => {
  const base = slugText(s).slice(0, 100).replace(/-$/, '') || 'item'
  let id = base, n = 2
  while (taken.includes(id)) id = base + '-' + n++
  return id
}
