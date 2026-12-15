import { useState } from 'react'
import { DisplayPopover } from '../../src/design-system'

export default function ListPreferences() {
  const [view, setView] = useState('list')
  const [order, setOrder] = useState('Priority')
  const [showId, setShowId] = useState(true)
  return (
    <DisplayPopover view={view} onViewChange={setView}
      ordering={order} orderingOptions={['Priority', 'Title', 'Creation date']}
      onOrderingChange={setOrder}
      properties={[{ id: 'key', label: 'Issue ID', visible: showId }]}
      onToggleProperty={(_, visible) => setShowId(visible)}
      onReset={() => {
        setView('list')
        setOrder('Priority')
        setShowId(true)
      }} />
  )
}
