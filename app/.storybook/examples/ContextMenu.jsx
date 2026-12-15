import { useState } from 'react'
import { ContextMenu, IconButton, Inline, Text } from '../../src/design-system'

export default function DocumentActions() {
  const [pinned, setPinned] = useState(false)
  const items = [{
    id: 'favorite', label: pinned ? 'Remove from favorites' : 'Add to favorites',
    icon: 'star', onSelect: () => setPinned(!pinned),
  }]
  return (
    <ContextMenu items={items}>
      {(show, open) =>
        <Inline gap={3}>
          <Text role="status">Launch brief{pinned && ' (favorite)'}</Text>
          <IconButton icon="more" label="Document actions"
            aria-haspopup="menu" aria-expanded={open} onClick={show} />
        </Inline>
      }
    </ContextMenu>
  )
}
