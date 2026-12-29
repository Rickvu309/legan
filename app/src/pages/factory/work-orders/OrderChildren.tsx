import type { WorkOrder } from '../../../../../shared/index.ts'
import { Avatar, Button, ProgressRing, Tooltip, usePopover } from '../../../design-system/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { recordPath } from '../kit/kinds.ts'
import { Section } from '../kit/RecordPage.tsx'
import { useShortList } from '../kit/ShortList.tsx'
import { linkOrder } from './changes.ts'
import { openNewWorkOrder } from './NewWorkOrder.tsx'
import { OrderLink } from './OrderLink.tsx'
import { linkItems, OrderPicker } from './OrderPicker.tsx'
import { OrderStage, RowMark } from './OrderStage.tsx'
import { canBeParent } from './relations.ts'
import type { OrderRow } from './row.ts'
import { settled } from './rows.ts'

const FIRST = 8

export function OrderChildren({ order, rows }: { order: WorkOrder; rows: readonly OrderRow[] }) {
  const menu = usePopover<HTMLButtonElement>()
  const people = useDisplayPeople()
  const children = rows.filter(row => row.order.parent === order.id)
  const { shown, more } = useShortList(children, { first: FIRST })
  if (settled(order) && !children.length) return null
  const done = children.filter(row => row.stage === 'delivered').length
  const orders = rows.map(row => row.order)
  const value = children.map(row => row.id)
  const items = menu.open ? linkItems(rows, {
    value, allowed: id => canBeParent(orders, id)(order.id), pick: id => void linkOrder(id, { parent: value.includes(id) ? null : order.id }),
  }).map(item => {
    const other = rows.find(row => row.id === item.id)?.parent
    return other && other.id !== order.id ? { ...item, trail: `Under ${other.key} now` } : item
  }) : []
  return (
    <Section title="Child work orders" action={(
      <div className="wo-acts">
        {children.length > 0 && <span className="wo-progress"><ProgressRing done={done} total={children.length} size="sm" />delivered</span>}
        <Button ref={menu.ref} size="sm" icon="link" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>Link existing</Button>
        <Button size="sm" icon="plus" aria-label="Create child work order" onClick={() => openNewWorkOrder({ project: order.project, parent: order.id })}>Create</Button>
      </div>
    )}>
      {children.length > 0 && (
        <ul className="wo-links wo-children">
          {shown.map(row => {
            const name = people.find(one => one.id === row.assignee)?.name
            return (
              <OrderLink key={row.id} to={recordPath('workOrder', row.key)} name={row.name} meta={row.key} icon={<RowMark row={row} />}
                end={<><OrderStage row={row} />{row.assignee && name && <Tooltip label={name}><span className="wo-link-who"><Avatar id={row.assignee} size={18} /><span className="sr-only">{name}</span></span></Tooltip>}</>} />
            )
          })}
        </ul>
      )}
      {more}
      {menu.open && <OrderPicker anchor={menu.anchor} onClose={menu.close} align="end" label="Child work orders" items={items} />}
    </Section>
  )
}
