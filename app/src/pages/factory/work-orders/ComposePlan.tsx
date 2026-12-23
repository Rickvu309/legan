import { useState, type ReactNode } from 'react'
import type { Person, PriorityId, WorkOrder, WorkOrderType } from '../../../../../shared/index.ts'
import { Avatar, PriorityIcon, priorityLabel } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { ComposerChip } from '../kit/NewRecord.tsx'
import type { OrderFacts } from './arrange.ts'
import { assigneeItems, labelItems, orderItems, phaseItems, priorityItems, typeItems, type MenuItem } from './menus.tsx'
import { typeLabel } from './row.ts'
import { settled } from './rows.ts'

export type Plan = {
  phase: string | null
  priority: PriorityId | null
  assignee: string | null
  labels: string[]
  type: WorkOrderType | null
  parent: string | null
  blockedBy: string[]
}

type PlanProps = { project: string | null; plan: Plan; facts: Pick<OrderFacts, 'phases' | 'labels'> & { people: readonly Person[] }; set: (fields: Partial<Plan>) => void }

const MANY = 8
const NO_PROJECT: MenuItem[] = [{ id: 'none', label: 'Choose a project first', disabled: true }]

export function ComposePlan({ project, plan, facts, set }: PlanProps) {
  const me = useStore(s => s.session.me)
  const phase = facts.phases.find(one => one.id === plan.phase)
  const person = facts.people.find(one => one.id === plan.assignee)
  const priority = plan.priority === 'none' ? null : plan.priority
  return (
    <>
      <ComposerChip icon="calendar" label={phase?.name ?? 'Phase'} on={!!phase} menuLabel="Phase" search={facts.phases.length > MANY} width={300}
        items={project ? phaseItems(facts.phases, project, plan.phase, id => set({ phase: id })) : NO_PROJECT} />
      <ComposerChip icon="priorityNone" iconNode={<PriorityIcon priority={priority ?? 'none'} />} label={priority ? priorityLabel(priority) : 'Priority'} on={!!priority} menuLabel="Priority" width={220}
        items={priorityItems(plan.priority ?? 'none', id => set({ priority: id }))} />
      <ComposerChip icon="person" iconNode={person && <span aria-hidden="true"><Avatar person={person} size={14} /></span>} label={person?.name ?? 'Assignee'} on={!!person} menuLabel="Assignee" search={facts.people.length > MANY}
        items={assigneeItems(facts.people, me, plan.assignee, id => set({ assignee: id }))} />
    </>
  )
}

type Extra = 'labels' | 'type' | 'parent' | 'blockedBy'

type Orders = readonly WorkOrder[]

type Field = { id: Extra; name: string; icon: string; iconNode?: ReactNode; value: string | null; search: boolean; width: number; items: MenuItem[] }

const keysOf = (orders: Orders, ids: readonly string[]): string => ids.flatMap(id => orders.find(one => one.id === id)?.key ?? []).join(', ')

const orNone = (items: MenuItem[], label: string): MenuItem[] => items.length ? items : [{ id: 'none', label, disabled: true }]

function fieldsOf({ project, plan, facts, set, orders }: PlanProps & { orders: Orders }): Field[] {
  const chosen = facts.labels.filter(one => plan.labels.includes(one.id))
  const parents = orderItems(orders.filter(one => one.stage !== 'canceled'), plan.parent ? [plan.parent] : [], () => true, id => set({ parent: id }))
    .map(item => ({ ...item, radio: true }))
  const toggle = (id: string) => set({ blockedBy: plan.blockedBy.includes(id) ? plan.blockedBy.filter(one => one !== id) : [...plan.blockedBy, id] })
  const blockers = orderItems(orders.filter(one => !settled(one)), plan.blockedBy, () => true, toggle).map(item => ({ ...item, keepOpen: true }))
  return [
    {
      id: 'labels', name: 'Labels', icon: 'tag', iconNode: chosen.length > 0 ? <span className="wo-dot" style={{ background: chosen[0]!.color }} /> : undefined, search: facts.labels.length > MANY, width: 240,
      value: chosen.length > 2 ? `${chosen.length} labels` : chosen.map(one => one.name).join(', ') || null,
      items: orNone(labelItems(facts.labels, plan.labels, labels => set({ labels })), 'No labels yet'),
    },
    { id: 'type', name: 'Type', icon: 'customize', value: plan.type && typeLabel(plan.type), search: false, width: 220, items: typeItems(plan.type ?? 'build', type => set({ type })) },
    {
      id: 'parent', name: 'Parent', icon: 'facWorkOrders', value: plan.parent && `Under ${keysOf(orders, [plan.parent])}`, search: parents.length > MANY, width: 340,
      items: project ? [{ id: 'none', label: 'No parent', icon: 'facWorkOrders', radio: true, checked: !plan.parent, onSelect: () => set({ parent: null }) }, ...parents] : NO_PROJECT,
    },
    {
      id: 'blockedBy', name: 'Blocked by', icon: 'statusCanceled', search: blockers.length > MANY, width: 340,
      value: plan.blockedBy.length > 2 ? `Waits for ${plan.blockedBy.length} work orders` : plan.blockedBy.length ? `Waits for ${keysOf(orders, plan.blockedBy)}` : null,
      items: project ? orNone(blockers, 'No open work orders in this project') : NO_PROJECT,
    },
  ]
}

export function ComposeMore(props: PlanProps & { orders: Orders }) {
  const [opened, setOpened] = useState<Extra[]>([])
  const [touched, setTouched] = useState<Partial<Plan>>({})
  const fields = fieldsOf({ ...props, set: change => { setTouched(now => ({ ...now, ...change })); props.set(change) } })
  const shown = fields.filter(one => one.value || one.id in touched || opened.includes(one.id)).toSorted((a, b) => opened.indexOf(a.id) - opened.indexOf(b.id))
  const rest = fields.filter(one => !shown.includes(one))
  return (
    <>
      {shown.map(({ id, name, icon, iconNode, value, search, width, items }) => (
        <ComposerChip key={id} icon={icon} iconNode={iconNode} label={value ?? name} on={!!value} menuLabel={name} search={search} width={width} items={items} startOpen={opened.includes(id)} />
      ))}
      {rest.length > 0 && (
        <ComposerChip icon="more" iconOnly label="More fields" on={false} menuLabel="More fields" width={200}
          items={rest.map(({ id, name, icon }) => ({ id, label: name, icon, onSelect: () => setOpened(now => [...now, id]) }))} />
      )}
    </>
  )
}
