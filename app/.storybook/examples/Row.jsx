import { useState } from 'react'
import { Icon, Row, Stack, Text } from '../../src/design-system'

export default function PinnedFiles() {
  const [selected, setSelected] = useState(['Launch brief'])
  const files = ['Launch brief', 'Pricing FAQ', 'Release notes']
  return (
    <Stack fullWidth gap={0}>
      <Text size="xs" tone="muted" role="status">{selected.length} selected</Text>
      {files.map(title =>
        <Row key={title} leading={<Icon name="file" />} title={title}
          selected={selected.includes(title)} selecting={selected.length > 0}
          onSelect={checked => setSelected(checked
            ? [...selected, title]
            : selected.filter(item => item !== title))} />
      )}
    </Stack>
  )
}
