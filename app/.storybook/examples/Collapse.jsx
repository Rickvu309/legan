import { useState } from 'react'
import { Button, Collapse, Stack, Text } from '../../src/design-system'

export default function ReviewDetails() {
  const [open, setOpen] = useState(true)
  return (
    <Stack align="start">
      <Button kind="ghost" icon={open ? 'chevronDown' : 'chevronRight'}
        aria-expanded={open} onClick={() => setOpen(!open)}>Review notes</Button>
      <Collapse open={open}>
        <Text as="p">Add the new pricing link to the release email.</Text>
      </Collapse>
    </Stack>
  )
}
