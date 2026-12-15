import { useState } from 'react'
import { Button, EmptyState, IssueRow } from '../../src/design-system'

export default function IssueFilter() {
  const [filtered, setFiltered] = useState(true)
  if (!filtered) return <IssueRow id="MKT-19" title="Approve the brief" status="todo" />
  return (
    <EmptyState illustration="issues" title="No issues due today"
      text="Clear the due date filter to see the rest of the backlog.">
      <Button onClick={() => setFiltered(false)}>Clear filter</Button>
    </EmptyState>
  )
}
