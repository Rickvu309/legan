import { Icon, Inline, Stack, Text } from '../../src/design-system'

export default function DocumentSummary() {
  return (
    <Stack gap={1.5}>
      <Inline gap={2}>
        <Icon name="docRow" />
        <Text weight="semibold" tone="heading">Q1 launch brief</Text>
      </Inline>
      <Text variant="caption" tone="muted">Edited by Lan Nguyen on Jan 12</Text>
    </Stack>
  )
}
