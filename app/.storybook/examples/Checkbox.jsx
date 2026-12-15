import { useState } from 'react'
import { Checkbox, Inline, Stack, Text } from '../../src/design-system'

export default function ReviewChecklist() {
  const tasks = ['Check the recipient list', 'Approve the subject line']
  const [done, setDone] = useState([true, false])
  return (
    <Stack gap={3}>
      <Text weight="semibold" role="status">{done.filter(Boolean).length} of {tasks.length} complete</Text>
      {tasks.map((title, index) => (
        <Inline key={title} as="label" gap={2}>
          <Checkbox label={title} checked={done[index]}
            onChange={checked => setDone(done.map((v, i) => i === index ? checked : v))} />
          {title}
        </Inline>
      ))}
    </Stack>
  )
}
