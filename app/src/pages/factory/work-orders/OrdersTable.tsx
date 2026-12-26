import { useMemo, useState, type KeyboardEvent } from 'react'
import type { WorkOrderSort } from '../../../../../shared/index.ts'
import { Avatar, Icon, listCount, NothingFound, PriorityIcon, ProgressRing, RecordTable, Tag, toast, type DataTableGroup, type DataTableKey, type DataTableSort, type RecordTableMove } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { StageMark } from '../kit/marks.tsx'
import type { StageGroup } from '../kit/stages.ts'
import { phaseState, spanText } from '../phases/phases.ts'
import { foldId, nested, siblingBefore, slotsOf, stepOver, unfolded, type OrderGroup } from './arrange.ts'
import { dropOn, editOrder } from './changes.ts'
import { move as moveRow, reorder, verdictOf } from './dragMoves.ts'
import { assigneeItems, labelItems, lineItems, orderMenu, phaseItems, priorityItems, stageItems, typeItems, type MenuItem } from './menus.tsx'
import { ORDERS } from './orders-bulk.ts'
import { SORTS, useOrderColumns } from './OrdersColumns.tsx'
import { OrdersPhaseEdit } from './OrdersPhaseEdit.tsx'
import { OrdersSelection } from './OrdersSelection.tsx'
import type { OrderRow } from './row.ts'
import type { OrdersViewProps } from './view.ts'
import './orders-table.css'

const GROUP_STAGE = { 'Needs you': 'needs_input', Working: 'queued', Ready: 'ready', Draft: 'draft', Delivered: 'delivered', Canceled: 'canceled' } as const satisfies Record<StageGroup, string>

function Glyph({ group }: { group: OrderGroup }) {
  if (group.by === 'stage') return <StageMark stage={GROUP_STAGE[group.value as StageGroup]} />
  if (group.by === 'priority') return <PriorityIcon priority={group.id} />
  if (group.by === 'assignee') return group.value ? <Avatar id={group.value} size={18} /> : <Icon name="person" />
  if (group.by === 'label') return group.color ? <span className="wo-dot ot-groupdot" style={{ background: group.color }} /> : <Icon name="tag" />
  return <Icon name={group.by === 'blueprint' ? 'facBlueprints' : 'calendar'} />
}

const Share = ({ done, total }: { done: number; total: number }) => (
  <span className="ot-share"><span aria-hidden="true"><ProgressRing done={done} total={total} size="sm" label="" /></span><span>{done} of {total}<span className="ot-share-word"> delivered</span></span></span>
)

const NONE: DataTableKey[] = []

export function OrdersTable({ project, rows, arranged, facts, view, set, openId, onOpen, onAdd, onClear }: OrdersViewProps) {
  const me = useStore(s => s.session.me)
    const [selected, setSelected] = useState<DataTableKey[]>(NONE)
  const [news, setNews] = useState('')
  const { groups, count } = arranged
  const depths = useMemo(() => new Map(groups.flatMap(group => [...nested(group.rows).depth])), [groups])
  const picked = useMemo(() => {
    const ids = new Set(selected)
    return ids.size ? groups.flatMap(group => group.rows.filter(row => ids.has(row.id))) : []
  }, [selected, groups])
  const pickedIds = useMemo(() => picked.map(row => row.id), [picked])
  const { closed } = view
  const folds = useMemo(() => {
    const count = new Map<string, number>()
    for (const { rows: own } of groups) {
      const here = new Set(own.map(row => row.id))
      for (const { parent, id } of own) if (parent && parent.id !== id && here.has(parent.id)) count.set(parent.id, (count.get(parent.id) ?? 0) + 1)
    }
    const shut = new Set(closed)
    return {
      count: (id: string) => count.get(id) ?? 0,
      open: (id: string) => !shut.has(foldId(id)),
      toggle: (id: string) => set({ closed: shut.has(foldId(id)) ? closed.filter(one => one !== foldId(id)) : [...closed, foldId(id)] }),
    }
  }, [groups, closed, set])
  const columns = useOrderColumns(project, facts, view.group, folds)

  const sections = useMemo(() => groups.map((group): DataTableGroup<OrderRow> => {
    const { id, by, label, phase, done, counted } = group
    if (by === 'none') return { id, rows: unfolded(group.rows, closed) }
    const open = !closed.includes(id)
    return {
      id, rows: unfolded(group.rows, closed), keepEmpty: true, label, glyph: <Glyph group={group} />, open,
      onToggle: () => set({ closed: open ? [...closed, id] : closed.filter(one => one !== id) }),
      ...(phase && { meta: spanText(phase) }),
      ...(phase && phaseState(phase, facts.phases, facts.today) === 'current' && { badge: <Tag>Current</Tag> }),
      ...(counted > 0 && { count: undefined }),
      actions: <>{phase && <OrdersPhaseEdit phase={phase} />}{counted > 0 && <Share done={done} total={counted} />}</>,
      ...((by !== 'stage' || id === 'Draft') && { onAdd: () => onAdd(group), addLabel: 'Add work order' }),
    }
  }), [groups, closed, facts.phases, facts.today, set, onAdd])

  const sort: DataTableSort | null = SORTS.includes(view.sort) ? { key: view.sort, dir: view.direction } : null
  const useManual = () => set({ sort: 'manual', direction: 'asc' })
  const onSort = ({ key, dir }: DataTableSort) => set({ sort: key as WorkOrderSort, direction: dir })

  const groupOf = (row: OrderRow) => groups.find(group => group.rows.some(one => one.id === row.id))
  const stepped = (row: OrderRow, by: 1 | -1) => view.sort === 'manual' ? stepOver(rows, groupOf(row)?.rows ?? [], row.id, by) : null
  const step = (row: OrderRow, by: 1 | -1) => {
    if (view.sort !== 'manual') {
      toast('Rows move only in manual order', { tone: 'error', replaceKey: 'orders-manual', action: 'Use manual', onAction: useManual })
      return
    }
    const result = stepped(row, by)
    if (!result) return
    for (const [id, order] of result.places) editOrder(id, { order })
    setNews(`${row.key} is ${result.at} of ${result.of}`)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset['row']
    const row = id && rows.find(one => one.id === id)
    if (!row) return
    event.preventDefault()
    step(row, event.key === 'ArrowUp' ? -1 : 1)
  }

  const landing = ({ id, group, before }: RecordTableMove) => {
    const row = rows.find(one => one.id === id)
    const from = row && groupOf(row)
    const to = groups.find(one => one.id === group)
    return row && from && to ? { row, from, to, before: siblingBefore(to.rows, row, before === null ? null : String(before)) } : null
  }
  const canRowMove = (move: RecordTableMove): true | string => {
    const at = landing(move)
    if (!at) return 'This row is gone.'
    const verdict = verdictOf(at.row, at.from, at.to, view.sort === 'manual')
    if (verdict.kind === 'refused') return verdict.words
    if (verdict.kind === 'open') return true
    if (view.sort !== 'manual') return 'Rows move only in manual order'
    return at.before === undefined ? `${at.row.key} stays under ${at.row.parent?.key}, its parent` : true
  }
  const onRowMove = (move: RecordTableMove) => {
    const at = landing(move)
    if (!at) return
    const mover = { manual: view.sort === 'manual', say: setNews, useManual }
    if (at.from !== at.to) moveRow(at.row, at.from, at.to, view.sort === 'manual' ? at.before : undefined, mover)
    else if (at.before !== undefined) reorder(at.row, { ...at.to, rows }, at.before, mover)
  }

  const movesOf = (row: OrderRow): MenuItem[] => {
    const from = groupOf(row)
    if (!from || view.group === 'none') return []
    return slotsOf(view.group, facts).filter(one => one.id !== from.id).flatMap(slot => {
      const drop = dropOn(row, from, { by: view.group, value: slot.value, label: slot.label })
      if (!drop) return []
      return [{ id: slot.id, label: slot.label, onSelect: 'do' in drop ? () => drop.do() : () => { toast(drop.refused, { tone: 'error' }) } }]
    })
  }
  const rowActions = (row: OrderRow): MenuItem[] => {
    const moves = movesOf(row)
    const { id, pull } = row
    return orderMenu(row.order, [
      { id: 'open', label: 'Open', icon: 'expand', onSelect: () => onOpen(row.key) },
      ...(pull ? [{ id: 'pull', label: `Open pull request #${pull.number}`, icon: 'openOut', onSelect: () => { window.open(pull.url, '_blank', 'noopener') } }] : []),
      { separator: true },
      ...lineItems(row),
      { id: 'stage', label: 'Stage', icon: 'statusTodo', submenu: stageItems(row) },
      { id: 'priority', label: 'Priority', icon: 'priorityHigh', submenu: priorityItems(row.priority, priority => editOrder(id, { priority })) },
      { id: 'assignee', label: 'Assignee', icon: 'person', submenu: assigneeItems(facts.people, me, row.assignee, assignee => editOrder(id, { assignee })), submenuSearch: true },
      { id: 'phase', label: 'Phase', icon: 'calendar', submenu: phaseItems(facts.phases, project, row.phase, phase => editOrder(id, { phase })) },
      { id: 'type', label: 'Type', icon: 'issue', submenu: typeItems(row.type, type => editOrder(id, { type })) },
      ...(facts.labels.length ? [{ id: 'labels', label: 'Labels', icon: 'tag', submenu: labelItems(facts.labels, row.labels, labels => editOrder(id, { labels })), submenuSearch: true }] : []),
      { separator: true },
      { id: 'up', label: 'Move up', icon: 'chevronUp', shortcut: ['⌥', '↑'], disabled: !stepped(row, -1), onSelect: () => step(row, -1) },
      { id: 'down', label: 'Move down', icon: 'chevronDown', shortcut: ['⌥', '↓'], disabled: !stepped(row, 1), onSelect: () => step(row, 1) },
      ...(moves.length ? [{ id: 'move', label: 'Move to', icon: 'arrowRight', submenu: moves, submenuSearch: moves.length > 8 }] : []),
    ])
  }

  return (
    <div className="ot" data-picking={picked.length > 0 || undefined} onKeyDown={onKeyDown}>
      <RecordTable ruled fill growOnPhone label="Work orders" columns={columns} groups={sections} layout={view.columns} onLayoutChange={layout => set({ columns: layout })}
        sort={sort} onSort={onSort} onSortClear={useManual} onRowMove={onRowMove} canRowMove={canRowMove} onRowClick={row => onOpen(row.key)} rowActions={rowActions} selectedIds={pickedIds} onSelect={setSelected} openId={openId}
        depth={row => depths.get(row.id) ?? 0} empty={<NothingFound noun={ORDERS} onClear={onClear} />}
        footer={listCount(count, rows.length, ORDERS)} />
      <OrdersSelection project={project} rows={picked} facts={facts} onClear={() => setSelected(NONE)} />
      <div role="status" className="sr-only">{news}</div>
    </div>
  )
}
