import { type ComponentProps, type ReactNode } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Avatar, IconButton, Menu, PriorityIcon, PropertySection, Tag, priorityLabel, usePopover } from '../../../design-system/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { planningOf } from '../kit/fields.ts'
import { recordPath } from '../kit/kinds.ts'
import { LabelMenu } from '../kit/LabelMenu.tsx'
import { repositoryName } from '../kit/repository.ts'
import type { Edits } from '../kit/useEdits.ts'
import { usePhases } from '../phases/phases.ts'
import { linkOrder } from './changes.ts'
import { assigneeItems, phaseItems, priorityItems, stageItems, typeItems, type MenuItem } from './menus.tsx'
import { OrderProp } from './OrderProp.tsx'
import { linkItems, OrderPicker } from './OrderPicker.tsx'
import { OrderStage } from './OrderStage.tsx'
import { canBeParent } from './relations.ts'
import { useRepositories } from './repositories.ts'
import { repositoryItems } from './repositoryMenu.ts'
import { typeLabel, type OrderRow } from './row.ts'

export type PropertiesProps = { order: WorkOrder; row: OrderRow; rows: readonly OrderRow[]; edit: Edits<'workOrders'>['edit']; show?: 'all' | 'chips' | 'rest' }

export function OrderProperties({ order, row, rows, edit, show = 'all' }: PropertiesProps) {
  const people = useDisplayPeople()
  const me = useStore(s => s.session.me)
  const phases = usePhases(order.project)
  const repositories = useRepositories(order.repository)
  const { assignee, phase, priority, type, labels } = planningOf(order)
  const person = people.find(one => one.id === assignee)
  const { repository } = order
  const chips = show !== 'rest'
  const rest = show !== 'chips'
  return (
    <PropertySection title={show === 'chips' ? 'Assignee and stage' : 'Properties'} className="wo-props">
      {chips && <Picked label="Assignee" icon={person ? <span aria-hidden="true"><Avatar id={person.id} size={18} /></span> : 'person'} placeholder="No assignee" search items={() => assigneeItems(people, me, assignee, id => edit({ assignee: id }))}>{person?.name}</Picked>}
      {rest && <ParentRow order={order} rows={rows} />}
      {rest && <Picked label="Phase" icon="calendar" placeholder="No phase" search={phases.length > 8} width={280} items={() => phaseItems(phases, order.project, phase, id => edit({ phase: id }))}>{phases.find(one => one.id === phase)?.name}</Picked>}
      {chips && <Picked label="Stage" className="wo-stage-row" width={280} items={() => stageItems(row)}><OrderStage row={row} mark /></Picked>}
      {rest && <Picked label="Priority" icon={<PriorityIcon priority={priority} />} placeholder="No priority" items={() => priorityItems(priority, id => edit({ priority: id }))}>{priority === 'none' ? null : priorityLabel(priority)}</Picked>}
      {rest && <Picked label="Type" items={() => typeItems(type, id => edit({ type: id }))}>{typeLabel(type)}</Picked>}
      {rest && <LabelsRow value={labels} onChange={ids => edit({ labels: ids })} />}
      {rest && <Picked label="Repository" icon="folder" placeholder="Choose repository" width={320} search={repositories.length > 8} items={() => repositoryItems(repositories, repository, key => edit({ repository: key }), order.project)}>{repository && repositoryName(repository)}</Picked>}
    </PropertySection>
  )
}

type PickedProps = Pick<ComponentProps<typeof OrderProp>, 'icon' | 'placeholder' | 'className'> & { label: string; items: () => MenuItem[]; search?: boolean; width?: number; children?: ReactNode }

function Picked({ label, items, search = false, width = 240, children, ...row }: PickedProps) {
  const menu = usePopover<HTMLElement>()
  return (
    <>
      <OrderProp {...row} ref={menu.ref} label={label} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{children}</OrderProp>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={width} label={label} search={search} items={items()} />}
    </>
  )
}

function ParentRow({ order, rows }: { order: WorkOrder; rows: readonly OrderRow[] }) {
  const menu = usePopover<HTMLElement>()
  const parent = rows.find(one => one.id === order.parent)
  const set = (id: string | null) => void linkOrder(order.id, { parent: id })
  return (
    <div className="wo-parent">
      <OrderProp ref={menu.ref} icon="facWorkOrders" label="Parent" placeholder="No parent" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{parent?.name}</OrderProp>
      {parent && <IconButton size="sm" icon="arrowRight" label={`Open parent ${parent.key}`} onClick={() => navigate(recordPath('workOrder', parent.key))} />}
      {menu.open && <OrderPicker anchor={menu.anchor} onClose={menu.close} align="end" label="Parent" items={linkItems(rows, {
        value: parent ? [parent.id] : [], allowed: canBeParent(rows.map(one => one.order), order.id), pick: set,
        ...(parent && { none: { id: 'none', label: 'No parent', icon: 'close', onSelect: () => set(null) } }),
      })} />}
    </div>
  )
}

function LabelsRow({ value, onChange }: { value: readonly string[]; onChange: (ids: string[]) => void }) {
  const menu = usePopover<HTMLElement>()
  const labels = useStore(s => s.labels).filter(one => value.includes(one.id))
  return (
    <>
      <OrderProp ref={menu.ref} className="wo-labels" label="Labels" {...(!labels.length && { icon: 'tag' })} placeholder="Add label" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>
        {labels.length > 0 && labels.map(({ id, name, color }) => <Tag key={id} iconNode={<span className="wo-dot" style={{ background: color }} />}>{name}</Tag>)}
      </OrderProp>
      {menu.open && <LabelMenu anchor={menu.anchor} onClose={menu.close} value={value} onChange={onChange} />}
    </>
  )
}
