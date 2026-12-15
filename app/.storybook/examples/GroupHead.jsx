import { useState } from 'react'
import { GroupHead, Row, Stack, StatusIcon } from '../../src/design-system'

export default function CompletedIssues() {
  const [open, setOpen] = useState(true)
  const completed = ['Check mobile layout', 'Approve the headline']
  return (
    <Stack fullWidth gap={0}>
      <GroupHead glyph={<StatusIcon status="done" />} label="Done"
        count={completed.length} open={open} onToggle={() => setOpen(!open)} />
      {open && completed.map(title => <Row key={title} title={title} />)}
    </Stack>
  )
}
