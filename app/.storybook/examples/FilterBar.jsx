import { useState } from 'react'
import { FilterBar, Row, Stack } from '../../src/design-system'

export default function FilterByOwner() {
  const tasks = [
    { title: 'Approve the brief', owner: 'Lan' },
    { title: 'Check the links', owner: 'Minh' },
  ]
  const [filter, setFilter] = useState({ id: 'owner:Lan', field: 'Owner', operator: 'is', value: 'Lan' })
  const matches = tasks.filter(task => !filter || (task.owner === filter.value) === (filter.operator === 'is'))
  const clear = () => setFilter(null)
  return (
    <Stack fullWidth>
      <FilterBar filters={filter ? [filter] : []}
        availableFilters={[{ id: 'owner', label: 'Owner',
          options: tasks.map(({ owner }) => ({ value: owner, label: owner })) }]}
        onAdd={setFilter} onRemove={clear} onClear={clear}
        onToggleOperator={(_, operator) => setFilter({ ...filter, operator })} />
      {matches.map(task => <Row key={task.title} title={task.title} trailing={task.owner} />)}
    </Stack>
  )
}
