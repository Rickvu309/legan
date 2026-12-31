import type { ComponentProps } from 'react'
import type { Blueprint, FactoryPhase, Label, Person, PriorityId, WorkOrder, WorkOrderType } from '../../../../../shared/index.ts'
import { Avatar, Icon, type Menu, PRIORITIES, PriorityIcon } from '../../../design-system/index.ts'
import { byText } from '../kit/byText.ts'
import { archiveRecord } from '../kit/RecordPage.tsx'
import { recordMenu } from '../kit/recordMenu.ts'
import { stageIs } from '../kit/stages.ts'
import { addPhase, phaseState, spanText } from '../phases/phases.ts'
import { stageChanges, changeStage } from './changes.ts'
import { leaveLine } from '../press/leaveLine.ts'
import { isInLine } from '../press/line.ts'
import { openPress } from '../press/PressDialog.tsx'
import { TYPES, type OrderRow } from './row.ts'

export type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

export const priorityItems = (value: PriorityId | null, pick: (id: PriorityId) => void): MenuItem[] =>
  PRIORITIES.map(({ id, label }) => ({ id, label, iconNode: <PriorityIcon priority={id} />, radio: true, checked: value === id, onSelect: () => pick(id) }))

export const typeItems = (value: WorkOrderType | null, pick: (id: WorkOrderType) => void): MenuItem[] =>
  TYPES.map(({ id, label }) => ({ id, label, radio: true, checked: value === id, onSelect: () => pick(id) }))

export function assigneeItems(people: readonly Pick<Person, 'id' | 'name'>[], me: string, value: string | null | undefined, pick: (id: string | null) => void): MenuItem[] {
  const ordered = people.toSorted((a, b) => Number(b.id === me) - Number(a.id === me) || byText(a.name, b.name))
  return [
    { id: 'none', label: 'No assignee', icon: 'person', radio: true, checked: value === null, onSelect: () => pick(null) },
    ...ordered.map(({ id, name }) => ({ id, label: name, searchText: name, iconNode: <Avatar id={id} size={18} />, radio: true, checked: value === id, onSelect: () => pick(id) })),
  ]
}

export function phaseItems(phases: readonly FactoryPhase[], project: string, value: string | null | undefined, pick: (id: string | null) => void): MenuItem[] {
  return [
    { id: 'none', label: 'No phase', icon: 'calendar', radio: true, checked: value === null, onSelect: () => pick(null) },
    ...phases.map(phase => ({
      id: phase.id, label: phase.name, searchText: phase.name, icon: 'calendar', radio: true, checked: value === phase.id, onSelect: () => pick(phase.id),
      trail: phaseState(phase, phases) === 'current' ? `Current, ${spanText(phase)}` : spanText(phase),
    })),
    { separator: true },
    { id: 'new', label: 'New phase', icon: 'plus', onSelect: () => pick(addPhase(project).id) },
  ]
}

export const labelItems = (labels: readonly Label[], value: readonly string[], change: (ids: string[]) => void): MenuItem[] =>
  labels.map(({ id, name, color }) => ({
    id, label: name, searchText: name, iconNode: <span className="wo-dot" style={{ background: color }} />, checked: value.includes(id), keepOpen: true,
    onSelect: () => change(value.includes(id) ? value.filter(one => one !== id) : [...value, id]),
  }))

export function orderItems(orders: readonly Pick<WorkOrder, 'id' | 'key' | 'title'>[], value: readonly string[], allowed: (id: string) => boolean, pick: (id: string) => void): MenuItem[] {
  return orders.filter(one => value.includes(one.id) || allowed(one.id)).map(({ id, key, title }) => ({
    id, label: title, searchText: `${key} ${title}`, icon: 'facWorkOrders', trail: key, checked: value.includes(id), onSelect: () => pick(id),
  }))
}

export function blueprintItems(blueprints: readonly Blueprint[], value: string | null, pick: (id: string, revision: number) => void): MenuItem[] {
  const approved = blueprints.filter(one => one.approved)
  if (!approved.length) return [{ id: 'none', label: 'No approved blueprint in this project', disabled: true }]
  return approved.map(({ id, key, title, approved: at }) => ({ id, label: title, searchText: `${key} ${title}`, icon: 'facBlueprints', trail: key, radio: true, checked: value === id, onSelect: () => pick(id, at!.revision) }))
}

const STAGE_ICONS = { ready: 'check', draft: 'back', cancel: 'close', reopen: 'back' } as const

const STAYS: Partial<Record<string, string>> = { delivered: 'Delivered. This is final.', delivering: 'Being delivered. Wait for it to end.' }

export function stageItems(row: OrderRow): MenuItem[] {
  const changes = stageChanges(row)
  if (!changes.length) return [{ id: 'none', label: STAYS[row.stage] ?? 'It can’t be changed at this stage.', disabled: true }]
  return changes.map(({ change, label, missing }) => ({
    id: change, label, iconNode: <Icon name={STAGE_ICONS[change]} />, disabled: !!missing, danger: change === 'cancel', ...(missing && { trail: missing }), onSelect: () => changeStage(row, change),
  }))
}

export const lineItems = ({ id, key, order }: Pick<OrderRow, 'id' | 'key' | 'order'>): MenuItem[] => isInLine(order) || order.line ? [
  { id: 'anyway', label: 'Build anyway…', icon: 'bot', onSelect: () => openPress({ project: order.project, orders: [id], now: true }) },
  { id: 'leave', label: 'Take out of the line', icon: 'close', onSelect: () => leaveLine({ id, key }) },
  { separator: true },
] : []

export const orderMenu = (order: WorkOrder, own: MenuItem[], open = false): MenuItem[] => recordMenu({
  kind: 'workOrder', record: order, own, open, archive: stageIs(order.stage, 'keepsPlace') || order.archivedAt ? null : () => archiveRecord('workOrder', order),
})
