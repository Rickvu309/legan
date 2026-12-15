import { useState } from 'react'
import { Menu, PRIORITIES, PriorityIcon, PropertyList, PropertyRow, PropertySection, priorityLabel, usePopover } from '../../src/design-system'

export default function IssueDetails() {
  const [priority, setPriority] = useState('high')
  const menu = usePopover()
  return (
    <PropertyList>
      <PropertySection title="Properties">
        <PropertyRow label="Priority" icon={<PriorityIcon priority={priority} />}
          ref={menu.ref} aria-expanded={menu.open} aria-haspopup="menu" chevron onClick={menu.toggle}>
          {priorityLabel(priority)}
        </PropertyRow>
        <PropertyRow label="Project" icon="project">Q1 launch</PropertyRow>
      </PropertySection>
      {menu.open && (
        <Menu label="Priority" anchor={menu.anchor} onClose={menu.close}
          items={PRIORITIES.map(p => ({
            id: p.id, label: p.label, checked: p.id === priority, radio: true,
            onSelect: () => setPriority(p.id),
          }))} />
      )}
    </PropertyList>
  )
}
