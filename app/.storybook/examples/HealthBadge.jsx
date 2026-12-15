import { HealthBadge, Inline, Stack, Text } from '../../src/design-system'

export default function LaunchHealth() {
  return (
    <Stack gap={3}>
      <Inline justify="between" gap={6} wrap>
        <Text tone="heading">Q1 launch</Text>
        <HealthBadge health="at-risk" />
      </Inline>
      <Text tone="muted">The pricing page still needs legal approval.</Text>
    </Stack>
  )
}
