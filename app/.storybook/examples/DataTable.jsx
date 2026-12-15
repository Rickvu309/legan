import { useState } from 'react'
import { DataTable, HealthBadge } from '../../src/design-system'

export default function ProjectsByTeam() {
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' })
  const projects = [
    { id: 'q1', name: 'Q1 launch', team: 'Marketing', health: 'on-track' },
    { id: 'docs', name: 'Help center', team: 'Support', health: 'at-risk' },
    { id: 'web', name: 'Pricing page', team: 'Design', health: 'on-track' },
  ]
  const rows = projects.sort((a, b) =>
    a[sort.key].localeCompare(b[sort.key]) * (sort.dir === 'asc' ? 1 : -1))
  return (
    <DataTable label="Projects" stackOnNarrow rows={rows} sort={sort} onSort={setSort}
      columns={[
        { key: 'name', label: 'Project', sortable: true },
        { key: 'team', label: 'Team', sortable: true },
        { key: 'health', label: 'Health', render: p => <HealthBadge health={p.health} /> },
      ]} />
  )
}
