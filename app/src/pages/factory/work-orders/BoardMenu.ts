import type { OrderGroup } from './arrange.ts'
import { slotsOf, type OrderFacts } from './arrange.ts'
import { dropOn, editOrder } from './changes.ts'
import { move, neighborOf, reorder, type Mover } from './dragMoves.ts'
import { assigneeItems, labelItems, lineItems, orderMenu, phaseItems, priorityItems, stageItems, typeItems, type MenuItem } from './menus.tsx'
import type { OrderRow } from './row.ts'
import './orders-icons.ts'

const SEARCH_FROM = 9

type MenuFor = { row: OrderRow; from: OrderGroup; groups: readonly OrderGroup[]; facts: OrderFacts; project: string; me: string; mover: Mover; onOpen: (key: string) => void }

function targets({ row, from, groups, facts, mover }: MenuFor): MenuItem[] {
  const all = slotsOf(from.by, facts).map(slot => groups.find(one => one.id === slot.id) ?? { ...slot, by: from.by, rows: [], done: 0, counted: 0 })
  return all.filter(to => { const drop = dropOn(row, from, to); return drop && 'do' in drop })
    .map(to => ({ id: to.id, label: to.label, searchText: to.label, onSelect: () => { move(row, from, to, undefined, mover) } }))
}

export function cardMenu(at: MenuFor): MenuItem[] {
  const { row, from, facts, project, me, mover, onOpen } = at
  const { id, pull } = row
  const to = targets(at)
  const up = neighborOf(from.rows, id, -1), down = neighborOf(from.rows, id, 1)
  const step = (before: string | null | undefined) => () => { if (before !== undefined) reorder(row, from, before, mover) }
  const fields: MenuItem[] = [
    { id: 'stage', label: 'Stage', icon: 'statusTodo', submenu: stageItems(row) },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', submenu: priorityItems(row.priority, priority => editOrder(id, { priority })) },
    { id: 'assignee', label: 'Assignee', icon: 'person', submenu: assigneeItems(facts.people, me, row.assignee, assignee => editOrder(id, { assignee })), submenuSearch: true },
    { id: 'phase', label: 'Phase', icon: 'calendar', submenu: phaseItems(facts.phases, project, row.phase, phase => editOrder(id, { phase })) },
    { id: 'type', label: 'Type', icon: 'issue', submenu: typeItems(row.type, type => editOrder(id, { type })) },
    ...(facts.labels.length ? [{ id: 'labels', label: 'Labels', icon: 'tag', submenu: labelItems(facts.labels, row.labels, labels => editOrder(id, { labels })), submenuSearch: true }] : []),
  ]
  return orderMenu(row.order, [
    { id: 'open', label: 'Open', icon: 'expand', onSelect: () => onOpen(row.key) },
    ...(pull ? [{ id: 'pull', label: `Open pull request #${pull.number}`, icon: 'openOut', onSelect: () => { window.open(pull.url, '_blank', 'noopener') } }] : []),
    { separator: true },
    ...lineItems(row),
    ...(to.length ? [{ id: 'move', label: 'Move to', icon: 'arrowRight', submenu: to, submenuSearch: to.length >= SEARCH_FROM }] : []),
    { id: 'up', label: 'Move up', icon: 'chevronUp', shortcut: '⌥↑', disabled: up === undefined, onSelect: step(up) },
    { id: 'down', label: 'Move down', icon: 'chevronDown', shortcut: '⌥↓', disabled: down === undefined, onSelect: step(down) },
    { separator: true },
    ...fields.filter(one => one.id !== from.by),
  ])
}
