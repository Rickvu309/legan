import { useMemo } from 'react'
import type { KeptViews, WorkOrdersView } from '../../../../../shared/index.ts'
import { getState, uid, update, useStore } from '../../../lib/store.ts'
import type { Arranged, OrderFacts, OrderGroup } from './arrange.ts'
import type { OrderRow } from './row.ts'

export const DEFAULT_VIEW: WorkOrdersView = {
  show: 'table', group: 'phase', sort: 'manual', direction: 'asc', children: true,
  columns: { hidden: ['phase', 'type', 'blueprint', 'labels', 'pull'] }, filters: [], closed: [],
}

type Kept = KeptViews<WorkOrdersView>

const NONE: Kept = {}

const keptOf = (project: string): Kept => getState().factoryViews?.workOrders?.[project] ?? NONE

function keep(project: string, change: (now: Kept) => Kept): void {
  update(s => ({ factoryViews: { ...s.factoryViews, workOrders: { ...s.factoryViews?.workOrders, [project]: change(s.factoryViews?.workOrders?.[project] ?? NONE) } } }))
}

const compared = ({ filters, ...rest }: WorkOrdersView): string =>
  JSON.stringify([Object.entries({ ...rest, closed: [] }).toSorted(([a], [b]) => a.localeCompare(b)), filters.filter(one => one.values.length)])

export const sameView = (a: WorkOrdersView, b: WorkOrdersView): boolean => compared(a) === compared(b)

export function useOrdersView(project: string) {
  const kept = useStore(s => s.factoryViews?.workOrders?.[project]) ?? NONE
  return useMemo(() => {
    const saved = kept.saved ?? []
    const using = saved.find(one => one.id === kept.using) ?? null
    const base = using ? { ...DEFAULT_VIEW, ...using.view } : DEFAULT_VIEW
    const view = { ...base, ...kept.now }
    return {
      view, saved, using,
      changed: !sameView(view, base),
      set: (change: Partial<WorkOrdersView>) => keep(project, now => ({ ...now, now: { ...view, ...now.now, ...change } })),
      reset: () => keep(project, ({ using: own, saved: all }) => ({ ...(own !== undefined && { using: own }), ...(all && { saved: all }) })),
      open: (id: string | null) => keep(project, ({ saved: own }) => ({ ...(own && { saved: own }), using: id })),
      save: (name: string) => {
        const id = uid('fvw')
        keep(project, now => ({ saved: [...(now.saved ?? []), { id, name, view }], using: id }))
      },
      saveChanges: () => keep(project, now => ({ using: now.using ?? null, saved: (now.saved ?? []).map(one => one.id === now.using ? { ...one, view } : one) })),
      rename: (id: string, name: string) => keep(project, now => ({ ...now, saved: (now.saved ?? []).map(one => one.id === id ? { ...one, name } : one) })),
      remove: (id: string) => {
        const before = keptOf(project)
        keep(project, now => ({ ...now, ...(now.using === id && { using: null }), saved: (now.saved ?? []).filter(one => one.id !== id) }))
        return () => keep(project, () => before)
      },
    }
  }, [kept, project])
}

export type OrdersView = ReturnType<typeof useOrdersView>

export type OrdersViewProps = {
  project: string
  rows: readonly OrderRow[]
  arranged: Arranged
  facts: OrderFacts
  view: WorkOrdersView
  set: (change: Partial<WorkOrdersView>) => void
  openId: string | null
  onOpen: (key: string) => void
  onAdd: (group: OrderGroup) => void
  onClear: () => void
}
