import { useState } from 'react'
import { Button, ButtonGroup, Stack, Text } from '../../src/design-system'

export default function DocumentHistory() {
  const drafts = ['First draft', 'Reviewed draft', 'Published brief']
  const [index, setIndex] = useState(1)
  return (
    <Stack gap={3} align="center">
      <Text role="status">{drafts[index]}</Text>
      <ButtonGroup ariaLabel="Version history">
        <Button icon="arrowLeft" disabled={index === 0}
          onClick={() => setIndex(index - 1)}>Earlier</Button>
        <Button disabled={index === drafts.length - 1}
          onClick={() => setIndex(index + 1)}>Later</Button>
      </ButtonGroup>
    </Stack>
  )
}
