import { useState } from 'react'
import { Button, Dialog, Inline, Stack, Text } from '../../src/design-system'

export default function RemoveIssue() {
  const [open, setOpen] = useState(false)
  const [removed, setRemoved] = useState(false)
  const close = () => setOpen(false)
  if (removed) return <Text role="status">MKT-17 removed from Q1 launch.</Text>
  return (
    <Inline wrap>
      <Text>MKT-17 Approve the brief</Text>
      <Button onClick={() => setOpen(true)}>Remove from project</Button>
      {open && (
        <Dialog title="Remove MKT-17?" onClose={close} width={420}
          footer={<>
            <Button kind="ghost" onClick={close}>Cancel</Button>
            <Button kind="danger" onClick={() => setRemoved(true)}>Remove</Button>
          </>}>
          <Stack padding={5}>The issue will stay in the Marketing team’s backlog.</Stack>
        </Dialog>
      )}
    </Inline>
  )
}
