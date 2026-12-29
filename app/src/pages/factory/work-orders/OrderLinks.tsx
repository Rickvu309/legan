import type { WorkOrder } from '../../../../../shared/index.ts'
import { IconButton, Menu, PropertySection, usePopover } from '../../../design-system/index.ts'
import { recordPath } from '../kit/kinds.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { LINKS_OFFLINE, linkOrder, linksReachable } from './changes.ts'
import { OrderLink } from './OrderLink.tsx'
import { linkItems } from './OrderPicker.tsx'
import { canBlock } from './relations.ts'
import type { OrderRow } from './row.ts'
import { RowMark } from './OrderStage.tsx'
import { settled } from './rows.ts'

const FIRST = 8

const toggled = (ids: readonly string[], id: string): string[] => ids.includes(id) ? ids.filter(one => one !== id) : [...ids, id]

type GroupProps = { label: string; linked: readonly OrderRow[]; remove: (id: string) => void; words: (key: string) => string }

function Group({ label, linked, remove, words }: GroupProps) {
  const { shown, more } = useShortList(linked, { first: FIRST })
  if (!linked.length) return null
  return (
    <div role="group" aria-label={label}>
      <p className="wo-links-head">{label}</p>
      <ul className="wo-links">
        {shown.map(row => (
          <OrderLink key={row.id} to={recordPath('workOrder', row.key)} name={row.name} meta={`${row.key}, ${row.short}`} icon={<RowMark row={row} />}
            remove={{ label: words(row.key), onClick: () => remove(row.id) }} />
        ))}
      </ul>
      {more}
    </div>
  )
}

export function OrderLinks({ order, rows }: { order: WorkOrder; rows: readonly OrderRow[] }) {
  const menu = usePopover<HTMLButtonElement>()
  const orders = rows.map(row => row.order)
  const waits = order.blockedBy ?? []
  const blockedBy = rows.filter(row => waits.includes(row.id))
  const blocking = rows.filter(row => row.order.blockedBy?.includes(order.id))
  if (settled(order) && !blockedBy.length && !blocking.length) return null
  const wait = (id: string) => void linkOrder(order.id, { blockedBy: toggled(waits, id) })
  const block = (id: string) => void linkOrder(id, { blockedBy: toggled(rows.find(row => row.id === id)?.order.blockedBy ?? [], order.id) })
  return (
    <PropertySection title="Dependencies" className="wo-group" action={<IconButton ref={menu.ref} size="sm" icon="plus" label="Add dependency" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />}>
      <Group label="Blocked by" linked={blockedBy} remove={wait} words={key => `Stop waiting for ${key}`} />
      <Group label="Blocking" linked={blocking} remove={block} words={key => `Stop blocking ${key}`} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={280} label="Add dependency" items={linksReachable() ? [
        { id: 'waits', label: 'Blocked by', submenu: linkItems(rows, { value: waits, allowed: canBlock(orders, order.id), pick: wait }), submenuWidth: 320, submenuSearch: true },
        { id: 'blocks', label: 'Blocking', submenu: linkItems(rows, { value: blocking.map(row => row.id), allowed: id => canBlock(orders, id)(order.id), pick: block }), submenuWidth: 320, submenuSearch: true },
      ] : [{ header: LINKS_OFFLINE }]} />}
    </PropertySection>
  )
}
