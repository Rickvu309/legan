import { useId, useState } from 'react'
import { Stack, Tabs, Text } from '../../src/design-system'

export default function ProjectNotes() {
  const [section, setSection] = useState('brief')
  const panel = useId()
  return (
    <Stack gap={3} fullWidth>
      <Tabs label="Project" variant="line" panelId={panel}
        value={section} onChange={setSection} tabs={[
          { id: 'brief', label: 'Brief' },
          { id: 'updates', label: 'Updates', count: 1 },
        ]} />
      <div role="tabpanel" id={panel} aria-labelledby={panel + '-' + section} tabIndex={0}>
        <Text>{section === 'brief' ? 'Launch the new pricing page.' : 'Lan approved the copy.'}</Text>
      </div>
    </Stack>
  )
}
