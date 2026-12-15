import { useState } from 'react'
import { Button, CommandMenu, Stack, Text } from '../../src/design-system'

export default function MoveIssue() {
  const [open, setOpen] = useState(true)
  const [team, moveTo] = useState('Marketing')
  const teams = ['Marketing', 'Design', 'Engineering']
  return (
    <Stack gap={3} align="center">
      <Text role="status">MKT-17 {team}</Text>
      {open
        ? <CommandMenu inline open context="Move to" placeholder="Find a team…"
            onClose={() => setOpen(false)} items={teams.map(name => ({
              id: name, label: name, icon: 'teams', onSelect: () => moveTo(name),
            }))} />
        : <Button onClick={() => setOpen(true)}>Move to team</Button>}
    </Stack>
  )
}
