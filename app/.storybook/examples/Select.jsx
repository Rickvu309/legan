import { useState } from 'react'
import { Select, Stack, Text } from '../../src/design-system'

export default function DefaultVisibility() {
  const [access, setAccess] = useState('team')
  return (
    <Stack gap={2}>
      <Text tone="heading">Who can view this project?</Text>
      <Select ariaLabel="Project visibility" variant="field"
        value={access} onChange={setAccess} options={[
          { value: 'team', label: 'Members of Marketing' },
          { value: 'workspace', label: 'Everyone in this workspace' },
          { value: 'invited', label: 'Invited people only' },
        ]} />
    </Stack>
  )
}
