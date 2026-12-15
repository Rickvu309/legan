import { Icon } from '../../../icons/Icon.jsx'

// Priority: how urgent an issue is, shown as a bar icon.
export const PRIORITIES = [
  { id: 'none', label: 'No priority', icon: 'priorityNone' },
  { id: 'urgent', label: 'Urgent', icon: 'priorityUrgent' },
  { id: 'high', label: 'High', icon: 'priorityHigh' },
  { id: 'medium', label: 'Medium', icon: 'priorityMedium' },
  { id: 'low', label: 'Low', icon: 'priorityLow' },
]

export function PriorityIcon({ priority, size }) {
  const p = PRIORITIES.find(x => x.id === priority) || PRIORITIES[0]
  return <Icon name={p.icon} size={size} />
}
export const priorityLabel = id => PRIORITIES.find(x => x.id === id)?.label ?? id
