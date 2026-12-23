import { useState } from 'react'
import { Row, Sheet } from '../../src/design-system'

const ORDERS = [
  { id: 'WO-1', name: 'Show a paid invoice as paid within a minute', about: 'The bank tells us within seconds. The portal should too.' },
  { id: 'WO-2', name: 'Remind a client three days before the due date', about: 'One email, with a link that opens the invoice.' },
  { id: 'WO-3', name: 'Hide drafts from the client', about: 'A draft is only for the office until someone sends it.' },
]

export default function SheetExample() {
  const [at, setAt] = useState('WO-2')
  const order = ORDERS.find(item => item.id === at)
  return (
    <div style={{ display: 'flex', height: 360, border: '1px solid var(--rule)', background: 'var(--panel)' }}>
      <Sheet id="example" label={order ? order.id + ' ' + order.name : ''} head={order?.id} onClose={() => setAt(null)}
        record={order && (
          <article key={order.id} style={{ padding: 'var(--space-2) var(--sheet-inset) var(--space-8)' }}>
            <h2 style={{ margin: 0, fontSize: 'var(--text-xl)', color: 'var(--heading)' }}>{order.name}</h2>
            <p>{order.about}</p>
          </article>
        )}>
        {ORDERS.map(item => <Row key={item.id} title={item.name} selected={item.id === at} onOpen={() => setAt(item.id)} />)}
      </Sheet>
    </div>
  )
}
