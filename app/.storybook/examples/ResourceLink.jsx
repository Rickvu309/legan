import { useState } from 'react'
import { ResourceLink, Stack, Text } from '../../src/design-system'

export default function LinkedDocument() {
  const [open, setOpen] = useState(false)
  return (
    <Stack align="start" gap={3}>
      <ResourceLink title="Launch brief" icon="file" tone="review"
        subtitle={open ? 'Hide preview' : 'Preview'} onClick={() => setOpen(!open)} />
      {open && <Text as="p">Send the announcement after the pricing page goes live.</Text>}
    </Stack>
  )
}
