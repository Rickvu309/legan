import { useState } from 'react'
import { Button, Popover, Stack, Text, usePopover } from '../../src/design-system'

export default function IssueReminder() {
  const reminder = usePopover()
  const [when, setWhen] = useState('')
  return (
    <Stack align="start">
      <Button ref={reminder.ref} aria-expanded={reminder.open} aria-haspopup="dialog"
        icon="bell" onClick={reminder.toggle}>{when || 'Remind me'}</Button>
      {reminder.open && (
        <Popover anchor={reminder.anchor} onClose={reminder.close} label="Reminder">
          <Stack padding={2}>
            <Text size="xs" tone="muted">Remind me about MKT-17</Text>
            {['In an hour', 'Tomorrow', 'Next week'].map(time =>
              <Button key={time} kind="ghost"
                onClick={() => { setWhen(time); reminder.close() }}>{time}</Button>
            )}
          </Stack>
        </Popover>
      )}
    </Stack>
  )
}
