import { Inline, Sparkline, Stack, Text } from '../../src/design-system'

export default function IssueTrend() {
  const counts = [3, 4, 3, 7, 6, 9, 12]
  return (
    <Inline gap={5} wrap>
      <Stack gap={1}>
        <Text tone="muted" size="xs">Issues closed this week</Text>
        <Text size="xl" weight="semibold" tabular>{counts.at(-1)}</Text>
      </Stack>
      <Sparkline data={counts} width={112} height={36}
        label="Issues closed per day, Monday to Sunday. 3, 4, 3, 7, 6, 9, 12." />
    </Inline>
  )
}
