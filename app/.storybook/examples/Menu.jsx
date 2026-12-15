import { useState } from 'react'
import { Inline, Menu, Stack, STATUSES, StatusIcon, statusLabel } from '../../src/design-system'

export default function IssueStatus() {
  const [status, setStatus] = useState('in-progress')
  return (
    <Stack gap={3}>
      <Inline role="status">
        <StatusIcon status={status} /> MKT-17 {statusLabel(status)}
      </Inline>
      <Menu inline width={240} search placeholder="Change status" label="Status"
        items={STATUSES.map(option => ({
          id: option.id, label: option.label,
          radio: true, checked: status === option.id,
          iconNode: <StatusIcon status={option.id} />,
          onSelect: () => setStatus(option.id),
        }))} />
    </Stack>
  )
}
