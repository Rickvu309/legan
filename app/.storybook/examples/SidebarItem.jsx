import { useState } from 'react'
import { SidebarItem } from '../../src/design-system'

export default function ProjectPages() {
  const [page, setPage] = useState('requirements')
  const row = (id, icon, label, count) => (
    <SidebarItem icon={icon} current={page === id} onClick={() => setPage(id)}
      count={count} countLabel="suggestions">{label}</SidebarItem>
  )
  return (
    <nav aria-label="Project" style={{ width: 220 }}>
      {row('requirements', 'documents', 'Requirements', 3)}
      {row('blueprints', 'projects', 'Blueprints')}
      {row('work-orders', 'issues', 'Work orders')}
    </nav>
  )
}
