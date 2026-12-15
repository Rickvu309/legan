import { useState } from 'react'
import { Inline, IssueRow, Stack, Text } from '../../src/design-system'

export default function LaunchChecklist() {
  const [selected, setSelected] = useState(['MKT-17'])
  const issues = [
    { id: 'MKT-17', title: 'Approve the brief', status: 'in-review', priority: 'high' },
    { id: 'MKT-18', title: 'Schedule the launch email', status: 'todo', priority: 'medium' },
    { id: 'MKT-19', title: 'Update the pricing page', status: 'in-progress', priority: 'high' },
  ]
  return (
    <Stack gap={1} fullWidth>
      <Inline justify="between">
        <Text weight="semibold">Q1 launch</Text>
        <Text size="xs" tone="muted" role="status">{selected.length} selected</Text>
      </Inline>
      {issues.map(issue =>
        <IssueRow key={issue.id} {...issue}
          selecting={selected.length > 0} selected={selected.includes(issue.id)}
          onSelect={checked => setSelected(checked
            ? [...selected, issue.id]
            : selected.filter(id => id !== issue.id))} />
      )}
    </Stack>
  )
}
