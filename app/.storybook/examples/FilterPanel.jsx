import { useState } from 'react'
import { FilterPanel, IconButton, usePopover } from '../../src/design-system'

const GROUPS = [{ id: 'phase', label: 'Phase' }, { id: 'status', label: 'Status' }, { id: 'none', label: 'None' }]
const STATUSES = [{ id: 'ready', label: 'Ready', count: 5 }, { id: 'building', label: 'Building', count: 3 }, { id: 'blocked', label: 'Blocked', count: 1 }]

export default function WorkOrderFilters() {
  const trigger = usePopover()
  const [group, setGroup] = useState('phase')
  const [statuses, setStatuses] = useState(['ready'])
  return (
    <>
      <IconButton ref={trigger.ref} kind="secondary" icon="filter" label="Display and filters"
        count={statuses.length ? 1 : 0} countLabel="filters on" aria-expanded={trigger.open} onClick={trigger.toggle} />
      {trigger.open && (
        <FilterPanel anchor={trigger.anchor} onClose={trigger.close}
          display={[{ id: 'group', label: 'Group by', icon: 'rows', options: GROUPS, value: group, onChange: setGroup }]}
          filters={[{ id: 'status', label: 'Status', icon: 'dashedCircle', options: STATUSES, values: statuses, onChange: setStatuses }]}
          onClear={() => setStatuses([])} />
      )}
    </>
  )
}
