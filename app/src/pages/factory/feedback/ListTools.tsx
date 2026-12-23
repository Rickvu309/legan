import type { ReactNode, Ref } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, IconButton, Input } from '../../../design-system/index.ts'

export type ListProps = { project: Project; open: string | null }

type ListToolsProps = { search: string; onSearch: (text: string) => void; what: string; filtering: number; filter: { open: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> }; add: ReactNode }

export function ListTools({ search, onSearch, what, filtering, filter, add }: ListToolsProps) {
  return (
    <div className="fb-tools">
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
