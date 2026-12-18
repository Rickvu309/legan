import { useState } from 'react'
import { ActionMenu, Row, Text } from '../../src/design-system'

export default function TemplateActions() {
  const [last, setLast] = useState('No action chosen')
  return (
    <>
      <Row title="Engagement letter for new clients" onOpen={() => setLast('Opened the template')}
        trailing={(
          <ActionMenu label="Actions for Engagement letter" items={[
            { id: 'edit', label: 'Edit template', icon: 'edit', onSelect: () => setLast('Edit template') },
            { id: 'copy', label: 'Duplicate', icon: 'copy', onSelect: () => setLast('Duplicate') },
            { separator: true },
            { id: 'delete', label: 'Delete template', icon: 'trash', danger: true, onSelect: () => setLast('Delete template') },
          ]} />
        )} />
      <Text role="status" tone="muted">{last}</Text>
    </>
  )
}
