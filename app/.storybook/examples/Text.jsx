import { Stack, Text } from '../../src/design-system'

export default function IssueHeading() {
  return (
    <Stack gap={2}>
      <Text variant="id" tone="muted">MKT-1</Text>
      <Text as="h2" variant="title" tone="heading">Draft the launch email</Text>
      <Text as="p" variant="reading">Confirm the recipient list before sending.</Text>
      <Text variant="caption" tone="muted">Updated by Lan Nguyen on Jan 12</Text>
    </Stack>
  )
}
