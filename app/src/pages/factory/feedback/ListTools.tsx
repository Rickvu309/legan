import type { ReactNode, Ref } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, IconButton, Input, SegmentedControl } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { modulePath } from '../frame/paths.ts'

const LISTS = [{ id: 'inbox', label: 'Inbox' }, { id: 'themes', label: 'Themes' }]

export type ListProps = { project: Project; open: string | null }

type ListToolsProps = { project: string; list: 'inbox' | 'themes'; search: string; onSearch: (text: string) => void; what: string; filtering: number; filter: { open: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> }; add: ReactNode }

export function ListTools({ project, list, search, onSearch, what, filtering, filter, add }: ListToolsProps) {
  return (
    <div className="fb-tools">
      <SegmentedControl label="Show" options={LISTS} value={list} onChange={id => navigate(modulePath(project, 'feedback', id === 'themes' ? 'themes' : ''))} />
      <Input type="search" className="fb-search" placeholder={`Search ${what}`} aria-label={`Search ${what}`} value={search} onChange={event => onSearch(event.target.value)} />
      <IconButton ref={filter.ref} icon="filter" kind="secondary" label={filtering ? `Display and filters, ${filtering} on` : 'Display and filters'} pressed={filter.open || filtering > 0} aria-haspopup="dialog" aria-expanded={filter.open} onClick={filter.toggle} />
      <span className="spacer" />
      {add}
    </div>
  )
}

export const NoMatches = ({ onClear }: { onClear: () => void }) => (
  <div className="fb-none"><p>Nothing matches.</p><Button size="sm" onClick={onClear}>Clear search and filters</Button></div>
)
