import { useState } from 'react'
import { Button, Inline, Text, toast } from '../../src/design-system'

export default function ArchiveIssue() {
  const [archived, setArchived] = useState(false)
  function archive() {
    setArchived(true)
    toast('MKT-17 archived', { action: 'Undo', onAction: () => setArchived(false) })
  }
  return (
    <Inline wrap>
      <Text>MKT-17 {archived ? 'Archived' : 'In progress'}</Text>
      <Button onClick={archive} disabled={archived}>Archive issue</Button>
    </Inline>
  )
}
