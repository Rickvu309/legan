import { asTyped, findsIn, fold } from '../../../foundations/fold.ts'

interface Row {
  label?: unknown
  searchText?: string
  header?: unknown
  separator?: boolean
  disabled?: boolean
}

export const titleOf = (item: Row) => String(item.searchText ?? item.label ?? '')
export const findItems = <T extends Row>(items: T[], query: string) => {
  const finds = findsIn(query)
  return items.filter(item => !item.separator && !item.header && finds(titleOf(item)))
}
export const isNamed = (item: Row, query: string) => asTyped(titleOf(item)) === asTyped(query)
export const firstMatch = <T extends Row>(items: T[], query: string) => {
  const open = items.filter(item => !item.disabled)
  return open.find(item => asTyped(titleOf(item)).includes(asTyped(query))) ?? open[0]
}
export const startingWith = <T extends Row>(items: T[], letters: string) => {
  const bare = fold(letters)
  return items.find(item => asTyped(titleOf(item)).startsWith(asTyped(letters))) ?? (bare ? items.find(item => fold(titleOf(item)).startsWith(bare)) : undefined)
}
