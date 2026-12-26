import { asTyped, findsIn, fold } from '../../../foundations/fold.ts'

interface Row {
  label: string
  group?: string
  keywords?: string[]
}

const textsOf = (item: Row) => [item.label, item.group, ...(item.keywords ?? [])].filter(text => !!text).map(String)

export const findCommands = <T extends Row>(items: T[], query: string) => {
  if (!query) return items
  const finds = findsIn(query)
  return items.filter(item => textsOf(item).some(finds))
}
export const startAt = (items: readonly Row[], query: string) => {
  const typed = asTyped(query)
  return Math.max(0, items.findIndex(item => textsOf(item).some(text => asTyped(text).includes(typed))))
}
export const keepFound = <T extends Row>(items: T[], query: string): (T & { starts: boolean })[] => {
  const bare = fold(query)
  const first = asTyped(query) === bare ? 0 : startAt(items, query)
  return items.map((item, i) => ({ ...item, starts: i === first, keywords: [...(item.keywords ?? []), i === first ? query : bare] }))
}
