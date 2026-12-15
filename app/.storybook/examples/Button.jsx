import { useState } from 'react'
import { Button, Inline, Text } from '../../src/design-system'

export default function BriefActions() {
  const [archived, setArchived] = useState(false)
  return (
    <Inline gap={3} wrap>
      <Text role="status">{archived ? 'Brief archived' : 'Q1 launch brief'}</Text>
      <Button onClick={() => setArchived(!archived)}>
        {archived ? 'Undo' : 'Archive brief'}
      </Button>
    </Inline>
  )
}
