import { useRef, useState } from 'react'
import { Menu, SelectionBar, useHotkey, useToastClearance } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { openPress } from '../press/PressDialog.tsx'
import { whoCanStart } from '../press/words.ts'
import type { OrderFacts } from './arrange.ts'
import { assigneeItems, labelItems, phaseItems, priorityItems, typeItems, type MenuItem } from './menus.tsx'
import { allowing, changeMany, editMany } from './orders-bulk.ts'
import type { OrderRow } from './row.ts'

type Kind = 'stage' | 'assignee' | 'phase' | 'priority' | 'type' | 'labels'

const FIELDS: { id: Kind; label: string; icon: string }[] = [
  { id: 'stage', label: 'Stage', icon: 'statusTodo' },
  { id: 'assignee', label: 'Assignee', icon: 'person' },
  { id: 'phase', label: 'Phase', icon: 'calendar' },
  { id: 'priority', label: 'Priority', icon: 'priorityHigh' },
  { id: 'type', label: 'Type', icon: 'issue' },
  { id: 'labels', label: 'Labels', icon: 'tag' },
]

const STAGES = [
  { id: 'ready', label: 'Mark ready', icon: 'check' },
  { id: 'draft', label: 'Back to draft', icon: 'back' },
  { id: 'cancel', label: 'Cancel…', icon: 'close' },
] as const

function RoomForToasts() {
  const ref = useRef<HTMLSpanElement>(null)
  useToastClearance(ref)
  return <span ref={ref} className="ot-clear" aria-hidden="true" />
}

type Props = { project: string; rows: readonly OrderRow[]; facts: OrderFacts; onClear: () => void }

export function OrdersSelection({ project, rows, facts, onClear }: Props) {
  const me = useStore(s => s.session.me)
  const [open, setOpen] = useState<{ kind: Kind; anchor: HTMLElement; before: readonly OrderRow[] } | null>(null)
  const common = <V,>(read: (row: OrderRow) => V): V | undefined => rows.every(row => read(row) === read(rows[0]!)) && rows.length ? read(rows[0]!) : undefined
  const itemsOf = ({ kind, before }: { kind: Kind; before: readonly OrderRow[] }): MenuItem[] => {
    switch (kind) {
      case 'stage': {
        const able = STAGES.flatMap(({ id, label, icon }): MenuItem[] => {
          const n = allowing(rows, id).length
          return n ? [{ id, label, icon, danger: id === 'cancel', trail: n < rows.length ? `${n} of ${rows.length}` : undefined, onSelect: () => changeMany(rows, id) }] : []
        })
        return able.length ? able : [{ id: 'none', label: 'No stage change for these', disabled: true }]
      }
      case 'assignee': return assigneeItems(facts.people, me, common(row => row.assignee), assignee => editMany(rows, before, () => ({ assignee })))
      case 'phase': return phaseItems(facts.phases, project, common(row => row.phase), phase => editMany(rows, before, () => ({ phase })))
      case 'priority': return priorityItems(common(row => row.priority) ?? null, priority => editMany(rows, before, () => ({ priority })))
      case 'type': return typeItems(common(row => row.type) ?? null, type => editMany(rows, before, () => ({ type })))
      case 'labels': {
        const shared = facts.labels.filter(one => rows.every(row => row.labels.includes(one.id))).map(one => one.id)
        return labelItems(facts.labels, shared, ids => {
          const added = ids.find(id => !shared.includes(id))
          const removed = shared.find(id => !ids.includes(id))
          editMany(rows, before, row => ({ labels: added ? [...row.labels.filter(id => id !== added), added] : row.labels.filter(id => id !== removed) }))
        })
      }
    }
  }
  const able = whoCanStart(rows).can.length
  const build = () => openPress({ project, orders: rows.map(row => row.id), onPressed: onClear })
  useHotkey('b', build, { enabled: rows.length > 0 })
  const press = { id: 'build', label: able === rows.length ? 'Build' : `Build ${able} of ${rows.length}`, icon: 'bot', shortcut: 'B', onClick: build }
  return (
    <>
      <SelectionBar count={rows.length} onClear={onClear} actions={[press, ...FIELDS.map(({ id, label, icon }) => ({ id, label, icon, onClick: (event: { currentTarget: HTMLElement }) => setOpen({ kind: id, anchor: event.currentTarget, before: rows }) }))]} />
      {rows.length > 0 && <RoomForToasts />}
      {open && rows.length > 0 && <Menu anchor={open.anchor} side="top" onClose={() => setOpen(null)} items={itemsOf(open)} label={FIELDS.find(one => one.id === open.kind)!.label} search={open.kind === 'labels' || open.kind === 'assignee'} />}
    </>
  )
}
