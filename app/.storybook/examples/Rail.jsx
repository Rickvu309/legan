import { useState } from 'react'
import { Inline, Rail, Text } from '../../src/design-system'

export default function WorkspaceDestinations() {
  const [current, setCurrent] = useState('issues')
  const items = [
    { id: 'issues', label: 'Issues', icon: 'railHome' },
    { id: 'inbox', label: 'Inbox', icon: 'railInbox' },
    { id: 'work', label: 'Work', icon: 'railWorkbench' },
  ]
  return (
    <Inline gap={5}>
      <Rail items={items} current={current} onNavigate={setCurrent} />
      <Text role="status">{items.find(item => item.id === current).label}</Text>
    </Inline>
  )
}
