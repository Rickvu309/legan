import { useRef, type MouseEvent, type ReactNode } from 'react'
import { Button } from '../../components/actions/Button/Button.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { SegmentedControl, type SegmentOption } from '../../components/navigation/SegmentedControl/SegmentedControl.tsx'
import { useBoxWidth } from '../../hooks/useBoxWidth.ts'
import { useHotkey } from '../../hooks/useHotkey.ts'
import { Icon } from '../../icons/Icon.tsx'
import { usePopover } from '../../overlays/Popover/Popover.tsx'
import type { ListNoun } from './listCount.ts'
import './ListTools.css'

const NARROW = 640

export interface ListToolsPanel {
  anchor: HTMLElement | null
  onClose: () => void
}

export interface ListToolsView {
  value: string
  options: readonly SegmentOption[]
  onChange: (id: string) => void
}

export interface ListToolsProps {
  noun: ListNoun
  searchLabel?: string
  search: string
  onSearch: (text: string) => void
  filtersOn?: number
  panel?: (at: ListToolsPanel) => ReactNode
  saved?: ReactNode | ((narrow: boolean) => ReactNode)
  view?: ListToolsView
  end?: ReactNode
}

export function ListTools({ noun, searchLabel, search, onSearch, filtersOn = 0, panel, saved, view, end }: ListToolsProps) {
  const bar = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const filter = usePopover<HTMLButtonElement>()
  const width = useBoxWidth(bar)
  const narrow = width != null && width < NARROW
  const label = searchLabel ?? `Search ${noun.mass ?? noun.many}`
  useHotkey('/', () => { field.current?.focus(); field.current?.select() }, { within: bar })
  useHotkey('f', filter.show, { enabled: !!panel, within: bar })
  return (
    <div ref={bar} className="list-tools" role="group" aria-label={`${label} and display`} data-narrow={narrow || undefined}>
      <div className="list-search">
        <Icon name="search" />
        <Input ref={field} role="searchbox" value={search} aria-label={label} aria-keyshortcuts="/" placeholder={narrow ? 'Search' : label} autoComplete="off" spellCheck={false}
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
      {panel && (
        <IconButton ref={filter.ref} kind="secondary" icon="filter" label="Display and filters" keys="F" count={filtersOn} countLabel="on"
          aria-haspopup="dialog" aria-expanded={filter.open} onClick={filter.toggle} />
      )}
      {typeof saved === 'function' ? saved(narrow) : saved}
      {(view || end) && (
        <div className="list-tools-end">
          {view && <SegmentedControl label="View" variant="inset" iconOnly={narrow} options={view.options} value={view.value} onChange={view.onChange} />}
          {end}
        </div>
      )}
      {panel && filter.open && panel({ anchor: filter.anchor, onClose: filter.close })}
    </div>
  )
}

export interface NothingFoundProps {
  noun: ListNoun
  onClear: () => void
}

export function NothingFound({ noun, onClear }: NothingFoundProps) {
  const clear = (event: MouseEvent<HTMLElement>) => {
    const field = event.currentTarget.closest('.panel, main, body')?.querySelector<HTMLElement>('.list-search input')
    onClear()
    field?.focus({ preventScroll: true })
  }
  return (
    <div role="status">
      <EmptyState variant="inline" title={noun.mass ? `No ${noun.mass} matches` : `No ${noun.many} match`}>
        <Button size="sm" onClick={clear}>Clear search and filters</Button>
      </EmptyState>
    </div>
  )
}
