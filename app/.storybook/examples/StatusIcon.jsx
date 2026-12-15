import { Inline, Stack, StatusIcon, STATUSES } from '../../src/design-system'

export default function IssueStatuses() {
  return (
    <Stack gap={3}>
      {STATUSES.map(status => (
        <Inline key={status.id}>
          <StatusIcon status={status.id} />
          {status.label}
        </Inline>
      ))}
    </Stack>
  )
}
