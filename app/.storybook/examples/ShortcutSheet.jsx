import { useState } from 'react'
import { ShortcutSheet, Stack, Text, useHotkey } from '../../src/design-system'

export default function ListShortcuts() {
  const [view, setView] = useState('List')
  useHotkey('v l', () => setView('List'))
  useHotkey('v b', () => setView('Board'))
  return (
    <Stack gap={3}>
      <Text role="status">{view} view</Text>
      <ShortcutSheet open inline groups={[{
        title: 'Change view',
        items: [{ label: 'List', keys: 'V then L' }, { label: 'Board', keys: 'V then B' }],
      }]} />
    </Stack>
  )
}
