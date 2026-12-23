import { useState } from 'react'
import { Tree } from '../../src/design-system'

export default function Requirements() {
  const [selected, setSelected] = useState('reopen')
  const items = [
    { id: 'sign-in', label: 'Client sign in', icon: 'docRow' },
    { id: 'invoices', label: 'Invoices', children: [
      { id: 'reopen', label: 'Reopen a paid invoice', icon: 'docRow', count: 3, countLabel: 'suggestions' },
      { id: 'partial', label: 'Partial payments', icon: 'docRow', unread: true },
    ] },
  ]
  return (
    <div style={{ width: 244 }}>
      <Tree id="example-requirements" label="Requirements" selected={selected} onOpen={setSelected}
        sections={[{ id: 'features', label: 'Features', items }]} />
    </div>
  )
}
