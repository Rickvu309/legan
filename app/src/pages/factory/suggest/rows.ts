import type { Block, Criterion, FactorySuggestion, SuggestedChange } from '../../../../../shared/index.ts'
import { applyChange } from './changes.ts'

export type Text = { title: string; body: Block[]; criteria: Criterion[] }

export type OpenChange = { suggestion: FactorySuggestion; change: SuggestedChange; fit: 'fits' | 'stale' }

export type Row<T = Block> =
  | { state: 'same'; item: T }
  | { state: 'changed'; change: string; before: T; after: T }
  | { state: 'added'; change: string; after: T }
  | { state: 'removed'; change: string; before: T }

type Part = 'body' | 'criteria'
type ItemOf<P extends Part> = Text[P][number]

const ORDER = { title: 0, body: 1, criteria: 2 } as const

export function rowsOf<P extends Part>(value: Text, changes: readonly OpenChange[], part: P): Row<ItemOf<P>>[] {
  let rows: Row<ItemOf<P>>[] = value[part].map(item => ({ state: 'same', item: item as ItemOf<P> }))
  const idOf = (row: Row<ItemOf<P>>) => row.state === 'same' ? row.item.id : row.state === 'removed' ? row.before.id : row.after.id
  for (const { suggestion, change, fit } of changes) {
    if (fit === 'stale' || change.part !== part) continue
    const shown = { ...value, [part]: rows.flatMap(row => row.state === 'removed' ? [row.before] : row.state === 'same' ? [row.item] : [row.after]) }
    const after = applyChange(shown, change, suggestion.changes)
    if (after.fit !== 'fits') continue
    const next = after.value[part] as ItemOf<P>[]
    const at = next.findIndex((item, i) => shown[part][i] !== item)
    const place = at < 0 ? next.length : at
    const old = rows[place]
    if (!change.before) {
      const item = next[place]
      if (item) rows = rows.toSpliced(place, 0, { state: 'added', change: change.id, after: item })
    } else if (old?.state === 'same') {
      const changed = next.find(item => item.id === idOf(old))
      rows = rows.with(place, change.after && changed ? { state: 'changed', change: change.id, before: old.item, after: changed } : { state: 'removed', change: change.id, before: old.item })
    }
  }
  return rows
}

export const withChanges = (value: Text, changes: readonly OpenChange[]): Row[] => rowsOf(value, changes, 'body')
export const withCriteria = (value: Text, changes: readonly OpenChange[]): Row<Criterion>[] => rowsOf(value, changes, 'criteria')

export function openChanges(value: Text, suggestions: readonly FactorySuggestion[]): OpenChange[] {
  const found = suggestions.flatMap(suggestion => suggestion.changes.filter(change => change.state === 'open').flatMap((change): OpenChange[] => {
    const { fit } = applyChange(value, change, suggestion.changes)
    return fit === 'done' ? [] : [{ suggestion, change, fit }]
  }))
  const places = new Map([...withChanges(value, found), ...withCriteria(value, found)].flatMap((row, i) => row.state === 'same' ? [] : [[row.change, i] as const]))
  const last = places.size + value.body.length + value.criteria.length
  return found
    .map((item, i) => ({ item, i, place: places.get(item.change.id) ?? last }))
    .toSorted((a, b) => ORDER[a.item.change.part] - ORDER[b.item.change.part] || a.place - b.place || a.i - b.i)
    .map(({ item }) => item)
}
