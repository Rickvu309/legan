import { AVATAR_COLORS, Avatar, Inline, Stack, Text } from '../../src/design-system'

export default function IssueOwner() {
  const owner = { name: 'Lan Nguyen', initials: 'LN', color: AVATAR_COLORS[1] }
  return (
    <Inline gap={3}>
      <Avatar person={owner} size={32} />
      <Stack gap={0.5}>
        <Text weight="medium" tone="heading">{owner.name}</Text>
        <Text size="xs" tone="muted">Marketing lead</Text>
      </Stack>
    </Inline>
  )
}
