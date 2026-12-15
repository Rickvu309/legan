import { useState } from 'react'
import { Row, SelectionBar, Stack, Text } from '../../src/design-system'

export default function ArchiveSelection() {
  const [rows, setRows] = useState(['Launch brief', 'Pricing FAQ', 'Checklist'])
  const [selection, select] = useState(rows.slice(0, 2))
  function archive() {
    setRows(rows.filter(name => !selection.includes(name)))
    select([])
  }
  return (
    <Stack gap={2} fullWidth>
      {!rows.length && <Text role="status">All documents archived.</Text>}
      {rows.map(name =>
        <Row key={name} title={name} selected={selection.includes(name)} selecting
          onSelect={checked => select(checked
            ? [...selection, name]
            : selection.filter(item => item !== name))} />
      )}
      <SelectionBar inline count={selection.length} onClear={() => select([])}
        actions={[{ id: 'archive', label: 'Archive', onClick: archive }]} />
    </Stack>
  )
}
