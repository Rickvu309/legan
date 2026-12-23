import { useMemo, useState } from 'react'
import type { ComponentProps } from 'react'
import type { KeptList } from '../../../../../shared/index.ts'
import type { FilterPanel, RecordTable } from '../../../design-system/index.ts'
import { update, useStore } from '../../../lib/store.ts'

type Sort = NonNullable<ComponentProps<typeof RecordTable>['sort']>
type Layout = NonNullable<ComponentProps<typeof RecordTable>['layout']>
type Checks = NonNullable<ComponentProps<typeof FilterPanel>['filters']>[number]

export type View = { search: string; group: string; sort: Sort; filters: Record<string, string[]>; layout: Layout; closed: string[] }

export type First = Pick<View, 'group' | 'sort'>

type Lasting = Omit<View, 'search'>

type List = 'testCases' | 'testRuns'

const blank = (first: First): Lasting => ({ filters: {}, layout: {}, closed: [], ...first })

const read = (first: First, kept: KeptList | undefined): Lasting =>
  kept ? { group: kept.group, sort: { key: kept.sort, dir: kept.direction }, filters: kept.filters, layout: kept.columns, closed: kept.closed } : blank(first)

const write = ({ group, sort, filters, layout, closed }: Lasting): KeptList => ({ group, sort: sort.key, direction: sort.dir, filters, columns: layout, closed })

const searches = new Map<string, string>()

function useSearch(id: string): [string, (text: string) => void] {
  const [search, setSearch] = useState(() => searches.get(id) ?? '')
  return [search, text => {
    searches.set(id, text)
    setSearch(text)
  }]
}

type Change = (fields: Partial<View>) => void

export function useListView(list: List, project: string, first: First) {
  const kept = useStore(s => s.factoryViews?.[list]?.[project])
  const [search, setSearch] = useSearch(`${list}:${project}`)
  const change: Change = ({ search: text, ...fields }) => {
    if (text !== undefined) setSearch(text)
    if (!Object.keys(fields).length) return
    update(({ factoryViews: all }) => ({ factoryViews: { ...all, [list]: { ...all?.[list], [project]: write({ ...read(first, all?.[list]?.[project]), ...fields }) } } }))
  }
  const lasting = useMemo(() => read(first, kept), [kept, first])
  return controlOf({ search, ...lasting }, change, first)
}

const runs = new Map<string, Lasting>()

export function useRunView(run: string, first: First) {
  const [lasting, setLasting] = useState(() => runs.get(run) ?? blank(first))
  const [search, setSearch] = useSearch(run)
  const change: Change = ({ search: text, ...fields }) => {
    if (text !== undefined) setSearch(text)
    setLasting(now => {
      const next = { ...now, ...fields }
      runs.set(run, next)
      return next
    })
  }
  return controlOf({ search, ...lasting }, change, first)
}

function controlOf(view: View, set: Change, first: First) {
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

export type ViewControl = ReturnType<typeof controlOf>

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()

export const matches = (search: string, ...texts: (string | undefined)[]): boolean => {
  const all = plain(texts.filter(Boolean).join(' '))
  return plain(search).split(/\s+/).every(word => all.includes(word))
}

export const byText = new Intl.Collator('vi', { numeric: true }).compare
