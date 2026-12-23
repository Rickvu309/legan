import { useMemo, useState } from 'react'
import { CellText, RecordTable, Tag } from '../../src/design-system'

const STATES = { ready: ['info', 'Ready'], building: ['progress', 'In progress'], done: ['success', 'Completed'] }

export default function WorkOrdersByPhase() {
  const [orders, setOrders] = useState([
    { id: 'WO-6', name: 'Show changed lines on an invoice', state: 'ready', phase: 'Phase 2' },
    { id: 'WO-4', name: 'Add a pay button to overdue invoices', state: 'building', phase: 'Phase 2' },
    { id: 'WO-1', name: 'Add reminder tables to the database', state: 'done', phase: 'Phase 1' },
  ])
  const [layout, setLayout] = useState({})
  const [selected, setSelected] = useState([])
  const columns = useMemo(() => [
    { key: 'name', label: 'Name', render: order => <CellText trail={order.id}>{order.name}</CellText> },
    { key: 'state', label: 'Status', width: 148,
      render: order => <Tag tone={STATES[order.state][0]}>{STATES[order.state][1]}</Tag>,
      menu: order => ({ label: 'Status', items: Object.entries(STATES).map(([state, [, label]]) => ({
        id: state, label, radio: true, checked: order.state === state,
        onSelect: () => setOrders(list => list.map(each => each.id === order.id ? { ...each, state } : each)),
      })) }) },
  ], [])
  const groups = ['Phase 2', 'Phase 1'].map(phase => ({ id: phase, label: phase, rows: orders.filter(order => order.phase === phase) }))
  return (
    <RecordTable label="Work orders" columns={columns} groups={groups} footer="3 work orders"
      layout={layout} onLayoutChange={setLayout} selectedIds={selected} onSelect={setSelected} />
  )
}
