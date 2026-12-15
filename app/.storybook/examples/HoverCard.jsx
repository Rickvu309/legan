import { useState } from 'react'
import { Button, HoverCard, Stack, Text } from '../../src/design-system'

export default function ProjectPreview() {
  const [open, setOpen] = useState(false)
  const preview = <Text>Marketing has 2 issues due March 31.</Text>
  return (
    <Stack align="start" gap={3}>
      <HoverCard content={preview}>
        <Button icon="projects" aria-expanded={open} onClick={() => setOpen(!open)}>
          Q1 launch
        </Button>
      </HoverCard>
      {open && <Text>Remaining work includes final copy and legal approval.</Text>}
    </Stack>
  )
}
