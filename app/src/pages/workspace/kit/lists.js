export function sortBy(list, sort, getters) {
  const get = getters[sort.key]
  if (!get) return list
  const m = sort.dir === 'desc' ? -1 : 1
  return [...list].sort((a, b) => {
    const x = get(a), y = get(b)
    return m * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)))
  })
}

const fold = text => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')

export const slug = (s, taken = []) => {
  const base = fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item'
  let id = base, n = 2
  while (taken.includes(id)) id = base + '-' + n++
  return id
}
