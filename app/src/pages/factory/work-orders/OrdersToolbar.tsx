import { useLayoutEffect, useRef, useState } from 'react'
import type { WorkOrdersView } from '../../../../../shared/index.ts'
import { Icon, IconButton, Input, SegmentedControl, toast, useHotkey, usePopover } from '../../../design-system/index.ts'
import type { Arranged, OrderFacts } from './arrange.ts'
import { orderCount } from './orders-bulk.ts'
import { csvOf, saveCsv } from './orders-csv.ts'
import { OrdersFilters } from './OrdersFilters.tsx'
import { OrdersSavedViews } from './OrdersSavedViews.tsx'
import type { OrderRow } from './row.ts'
import type { OrdersView } from './view.ts'
import './orders-icons.ts'
import './orders-table.css'

export type OrdersToolbarProps = { project: string; rows: readonly OrderRow[]; arranged: Arranged; facts: OrderFacts; views: OrdersView; search: string; onSearch: (text: string) => void }

const VIEWS = [
  { id: 'table', label: 'Table', icon: 'woTable' },
  { id: 'board', label: 'Board', icon: 'woBoard' },
  { id: 'roadmap', label: 'Roadmap', icon: 'woRoadmap' },
]
const NARROW = 640

export function OrdersToolbar({ project, rows, arranged, facts, views, search, onSearch }: OrdersToolbarProps) {
  const bar = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [narrow, setNarrow] = useState(false)
  const panel = usePopover<HTMLButtonElement>()
  const { view, set } = views
  useLayoutEffect(() => {
    const node = bar.current!
    const measure = () => setNarrow(node.clientWidth < NARROW)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useHotkey('/', () => { field.current?.focus(); field.current?.select() })
  useHotkey('f', panel.show)
  const save = () => {
    saveCsv(`work-orders-${facts.today}.csv`, csvOf(arranged.groups, facts))
    toast(`${orderCount(arranged.count)} exported`)
  }
  return (
    <div ref={bar} className="ob" role="group" aria-label="Search and display">
      <div className="ob-search">
        <Icon name="search" />
        <Input ref={field} value={search} aria-label="Search work orders" aria-keyshortcuts="/" placeholder={narrow ? 'Search' : 'Search by title or number'} autoComplete="off" spellCheck={false}
          onChange={event => onSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            if (search) onSearch('')
            else event.currentTarget.blur()
          }} />
        {search && <IconButton size="sm" icon="close" label="Clear search" onClick={() => { onSearch(''); field.current?.focus() }} />}
      </div>
      <IconButton ref={panel.ref} kind="secondary" icon="filter" label="Filters" keys="F" count={view.filters.length} countLabel="on" aria-haspopup="dialog" aria-expanded={panel.open} onClick={panel.toggle} />
      <OrdersSavedViews views={views} narrow={narrow} />
      <span className="ob-space" />
      <SegmentedControl label="View" variant="inset" iconOnly={narrow} options={VIEWS} value={view.show} onChange={show => set({ show: show as WorkOrdersView['show'] })} />
      <IconButton kind="secondary" icon="woExport" label="Export as CSV" disabled={!arranged.count} onClick={save} />
      {panel.open && <OrdersFilters anchor={panel.anchor} onClose={panel.close} project={project} rows={rows} facts={facts} views={views} search={search} />}
    </div>
  )
}
