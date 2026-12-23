import { useState } from 'react'
import type { ComponentProps } from 'react'
import type { FilterPanel, RecordTable } from '../../../design-system/index.ts'

type Sort = NonNullable<ComponentProps<typeof RecordTable>['sort']>
type Layout = NonNullable<ComponentProps<typeof RecordTable>['layout']>
type Checks = NonNullable<ComponentProps<typeof FilterPanel>['filters']>[number]

export type View = { search: string; group: string; sort: Sort; filters: Record<string, string[]>; layout: Layout }

const kept = new Map<string, View>()

export function useView(id: string, first: Pick<View, 'group' | 'sort'>) {
  const start: View = { search: '', filters: {}, layout: {}, ...first }
  const [view, setView] = useState(() => kept.get(id) ?? start)
  const set = (fields: Partial<View>) => setView(now => {
    const next = { ...now, ...fields }
    kept.set(id, next)
    return next
  })
  const filter = (field: string, label: string, options: Checks['options'], icon?: string): Checks => ({
    id: field, label, options, values: view.filters[field] ?? [], onChange: ids => set({ filters: { ...view.filters, [field]: ids } }), ...(icon && { icon }),
  })
  const passes = (field: string, values: readonly (string | null | undefined)[]): boolean => {
    const wanted = view.filters[field]
    return !wanted?.length || values.some(value => wanted.includes(value ?? 'none'))
  }
  const filtered = !!view.search.trim() || Object.values(view.filters).some(ids => ids.length)
  return {
    view, set, filter, passes, filtered, active: Object.values(view.filters).filter(ids => ids.length).length,
    clear: () => set({ search: '', filters: {} }),
    reset: () => set({ group: first.group, sort: first.sort, layout: {} }),
  }
}

export type ViewControl = ReturnType<typeof useView>

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()

export const matches = (search: string, ...texts: (string | undefined)[]): boolean => {
  const all = plain(texts.filter(Boolean).join(' '))
  return plain(search).split(/\s+/).every(word => all.includes(word))
}

export const byText = new Intl.Collator('vi', { numeric: true }).compare
