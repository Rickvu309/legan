import { useState } from 'react'
import { Button, PaneSection, Row, SidePane, Tag, Text } from '../../src/design-system'

export default function RequirementRelations() {
  const [open, setOpen] = useState(true)
  return (
    <div style={{ display: 'flex', height: 320 }}>
      <div style={{ flex: 1, minWidth: 0, padding: 'var(--space-4)' }}>
        <Text>Reminder emails</Text>
        <Button onClick={() => setOpen(true)}>Show relations</Button>
      </div>
      {open && (
        <SidePane id="example-relations" title="Relations" onClose={() => setOpen(false)}>
          <PaneSection label="Work orders" count={1}>
            <Row title={<>Send reminders from an hourly job <small>WO-13</small></>} trailing={<Tag tone="review">In review</Tag>} />
          </PaneSection>
        </SidePane>
      )}
    </div>
  )
}
