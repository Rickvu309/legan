import { useState } from 'react'
import { Checkbox, Inline, ProgressRing, Stack } from '../../src/design-system'

export default function SubIssues() {
  const [approved, setApproved] = useState(false)
  return (
    <Stack gap={3}>
      <Inline justify="between" gap={5}>
        Q1 launch
        <ProgressRing done={approved ? 3 : 2} total={3} pill />
      </Inline>
      <Inline as="label">
        <Checkbox label="Approve the brief" checked={approved} onChange={setApproved} />
        Approve the brief
      </Inline>
    </Stack>
  )
}
