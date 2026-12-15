import { useState } from 'react'
import { DatePicker, Stack, Text, formatDate } from '../../src/design-system'

export default function IssueDueDate() {
  const [due, setDue] = useState(null)
  return (
    <Stack gap={3} align="center">
      <Text role="status">{due ? 'Due ' + formatDate(due) : 'No due date'}</Text>
      <DatePicker value={due} onChange={setDue} />
    </Stack>
  )
}
