import { useMemo, useState, type KeyboardEvent } from 'react'
import { Button, EmptyState, IconButton, Input, SidebarItem, Tabs } from '../../../../design-system/index.ts'
import { useRecords } from '../../kit/useEdits.ts'
import { recordPath } from '../../kit/kinds.ts'
import type { DocKind } from '../../kit/spec.ts'
import { Filtered } from '../../kit/Filtered.tsx'
import { matches } from '../../tests/view.ts'
import { COLLECTION } from './sections.ts'

export type SpecView = { order: 'tree' | 'name' | 'recent'; title: string }

export const PLAIN_VIEW: SpecView = { order: 'tree', title: '' }

const DRAWN = 50

const ORDERS = [{ id: 'tree', label: 'Tree' }, { id: 'name', label: 'A–Z' }, { id: 'recent', label: 'Recent' }]

const ICON: Record<DocKind, string> = { requirement: 'docRow', blueprint: 'facBlueprints' }

export function SpecFilter({ view, onChange, onClose }: { view: SpecView; onChange: (view: SpecView) => void; onClose: () => void }) {
  return (
    <div className="fac-find" role="group" aria-label="View and filter" onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        document.querySelector<HTMLElement>('.fac-scroll :is([role=treeitem]:not(.tree-section), a.nav-item)')?.focus()
      }
    }}>
      <Tabs variant="line" label="Order" tabs={ORDERS} value={view.order} onChange={order => onChange({ ...view, order: order as SpecView['order'] })} />
      <div className="fac-find-field">
        <Input autoFocus value={view.title} placeholder="Filter by title…" aria-label="Filter by title" onChange={event => onChange({ ...view, title: event.target.value })} />
        <IconButton icon="close" label="Close view and filter" onClick={onClose} />
      </div>
    </div>
  )
}

function stepRows(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  event.preventDefault()
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('a.nav-item')]
  const next = rows.indexOf(event.target as HTMLElement) + step
  if (next < 0) document.querySelector<HTMLElement>('.fac-find input')?.focus()
  else rows[Math.min(next, rows.length - 1)]?.focus()
}

export function FoundSpecs({ kind, project, current, view, onClear }: { kind: DocKind; project: string; current: string | null; view: SpecView; onClear: () => void }) {
  const records = useRecords(COLLECTION[kind], project)
  const found = useMemo(() => {
    const kept = records.filter(one => !view.title.trim() || matches(view.title, one.title, one.key))
    if (view.order === 'recent') return kept.toSorted((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt))
    return kept.toSorted((a, b) => a.title.localeCompare(b.title))
  }, [records, view])
  const [all, setAll] = useState(false)
  const drawn = all ? found : found.slice(0, DRAWN)
  return (
    <nav aria-label="Found" onKeyDown={stepRows}>
      <Filtered count={found.length} total={records.length} search={view.title} onClear={onClear} />
      {drawn.map(one => <SidebarItem key={one.id} icon={ICON[kind]} to={recordPath(kind, one.key)} current={one.key === current}>{one.title || one.key}</SidebarItem>)}
      {found.length > drawn.length && <Button kind="ghost" size="sm" onClick={() => setAll(true)}>Show all {found.length.toLocaleString('en-US')}</Button>}
      {!found.length && <div role="status"><EmptyState variant="inline" title="No titles match" /></div>}
    </nav>
  )
}
