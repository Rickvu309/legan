import { Inline, PriorityIcon, PRIORITIES, Stack } from '../../src/design-system'

export default function PriorityScale() {
  return (
    <Stack gap={3}>
      {PRIORITIES.map(priority => (
        <Inline key={priority.id}>
          <PriorityIcon priority={priority.id} />
          {priority.label}
        </Inline>
      ))}
    </Stack>
  )
}
