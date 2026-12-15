import { Divider, Stack, Text } from '../../src/design-system'

export default function ReviewGroups() {
  return (
    <Stack gap={3} style={{ width: 320 }}>
      <Text>Review the launch brief</Text>
      <Divider label="Completed" />
      <Text tone="muted">Confirm the release date</Text>
    </Stack>
  )
}
