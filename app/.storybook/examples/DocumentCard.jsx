import { useState } from 'react'
import { DocumentCard, Stack, Text } from '../../src/design-system'

export default function BriefPreview() {
  const [open, setOpen] = useState(false)
  return (
    <Stack gap={3}>
      <DocumentCard title="Q1 launch brief" subtitle="Updated by Lan"
        preview="Rollout plan and launch checklist"
        selected={open} aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && <Text as="p">1. Confirm dates. 2. Approve copy. 3. Publish the pricing page.</Text>}
    </Stack>
  )
}
