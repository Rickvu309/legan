import type { ReactNode } from 'react'
import type { FeedbackView } from '../../../../../shared/index.ts'
import type { FilterPanelChecks } from '../../../design-system/index.ts'
import { byText } from '../kit/byText.ts'
import { filtered, matches, sorted } from './model.ts'

type Facets<T> = Record<string, (row: T) => readonly string[]>

type Arrange<T> = { search: string; view: FeedbackView; textOf: (row: T) => readonly string[]; facets: Facets<T>; orders: Record<string, (a: T, b: T) => number> }

export function arrange<T extends { key: string }>(all: readonly T[], { search, view, textOf, facets, orders }: Arrange<T>): { rows: T[]; filtering: number } {
  const rows = sorted(filtered(all.filter(row => matches(search, textOf(row))), view.filters, facets), view, orders)
  return { rows, filtering: Object.values(view.filters).filter(values => values.length).length }
}

export type Grouping = { order?: readonly string[]; label: (id: string) => string; glyph?: (id: string) => ReactNode }

type SetView = (change: Partial<FeedbackView>) => void

const inOrder = (ids: Iterable<string>, { order, label }: Grouping): string[] => {
  const rank = (id: string) => {
    const at = order?.indexOf(id) ?? -1
    return at < 0 ? Infinity : at
  }
  return [...new Set(ids)].toSorted((a, b) => (rank(a) - rank(b) || 0) || byText(label(a), label(b)))
}

export function groupsOf<T extends { key: string }>(rows: readonly T[], view: FeedbackView, facets: Facets<T>, names: Record<string, Grouping>, set: SetView) {
  const facet = facets[view.group]
  const naming = names[view.group]
  if (!facet || !naming) return null
  const byId = Map.groupBy(rows, row => facet(row)[0] ?? '')
  return inOrder(byId.keys(), naming).map(id => {
    const open = !view.closed.includes(id)
    return {
      id, label: naming.label(id), glyph: naming.glyph?.(id), rows: byId.get(id) ?? [], open,
      onToggle: () => set({ closed: open ? [...view.closed, id] : view.closed.filter(one => one !== id) }),
    }
  })
}

export function checksFor<T>(id: string, label: string, rows: readonly T[], view: FeedbackView, facets: Facets<T>, naming: Grouping, set: SetView): FilterPanelChecks {
  const counts = new Map<string, number>()
  for (const row of rows) for (const value of facets[id]!(row)) counts.set(value, (counts.get(value) ?? 0) + 1)
  const values = view.filters[id] ?? []
  return {
    id, label, values, options: inOrder([...counts.keys(), ...values], naming).map(value => ({ id: value, label: naming.label(value), count: counts.get(value) ?? 0, iconNode: naming.glyph?.(value) })),
    onChange: next => set({ filters: { ...view.filters, [id]: next } }),
  }
}

export function shownColumns(columns: readonly (readonly [string, string])[], view: FeedbackView, set: SetView): FilterPanelChecks {
  const hidden = view.columns.hidden ?? []
  return {
    id: 'columns', label: 'Columns', options: columns.map(([id, label]) => ({ id, label })), values: columns.map(([id]) => id).filter(id => !hidden.includes(id)),
    onChange: shown => set({ columns: { ...view.columns, hidden: columns.map(([id]) => id).filter(id => !shown.includes(id)) } }),
  }
}
