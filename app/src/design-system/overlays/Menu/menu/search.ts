import { fold } from '../../../foundations/fold.ts'

interface Row {
  label?: unknown
  searchText?: string
  header?: unknown
  separator?: boolean
  disabled?: boolean
}

const typed = (text: string) => text.normalize('NFC').toLowerCase()

export const titleOf = (item: Row) => String(item.searchText ?? item.label ?? '')
export const findItems = <T extends Row>(items: T[], query: string) => items.filter(item => !item.separator && !item.header && fold(titleOf(item)).includes(fold(query)))
export const isNamed = (item: Row, query: string) => typed(titleOf(item)) === typed(query)
export const firstMatch = <T extends Row>(items: T[], query: string) => {
  const open = items.filter(item => !item.disabled)
  return open.find(item => typed(titleOf(item)).includes(typed(query))) ?? open[0]
}
