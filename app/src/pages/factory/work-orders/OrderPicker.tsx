import type { ComponentProps } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Menu, type usePopover } from '../../../design-system/index.ts'
import { useRecords } from '../kit/useEdits.ts'
import { LINKS_OFFLINE, linksReachable, pickBlueprint } from './changes.ts'
import { blueprintItems, orderItems, type MenuItem } from './menus.tsx'
import type { OrderRow } from './row.ts'

type Placed = Pick<ComponentProps<typeof Menu>, 'anchor' | 'onClose' | 'align'>

export type Opened = Pick<ReturnType<typeof usePopover<HTMLElement>>, 'anchor' | 'close'>

type Links = { value: readonly string[]; allowed: (id: string) => boolean; pick: (id: string) => void; none?: MenuItem }

export function linkItems(rows: readonly OrderRow[], { value, allowed, pick, none }: Links): MenuItem[] {
  if (!linksReachable()) return [{ header: LINKS_OFFLINE }]
  const items = orderItems(rows.map(row => row.order), value, allowed, pick)
  if (!items.length && !none) return [{ header: 'No other work order in this project can be linked here.' }]
  return [...(none ? [none] : []), ...items]
}

export function OrderPicker({ label, items, ...placed }: Placed & { label: string; items: MenuItem[] }) {
  const search = items.some(one => one.id)
  return <Menu {...placed} width={320} label={label} search={search} placeholder="Find a work order…" items={items} />
}

export function BlueprintPicker({ order, ...placed }: Placed & { order: WorkOrder }) {
  const blueprints = useRecords('blueprints', order.project)
  const value = order.pins?.blueprint.id ?? null
  const items = blueprintItems(blueprints, value, (id, revision) => { if (id !== value) pickBlueprint(order.id, id, revision) })
  return <Menu {...placed} width={320} label="Blueprint" search={items.length > 1} placeholder="Find a blueprint…" items={items} />
}
