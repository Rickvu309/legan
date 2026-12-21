import { Icon } from '../../../icons/Icon.tsx'

export const PRIORITIES = [
  { id: 'none', label: 'No priority', icon: 'priorityNone' },
  { id: 'urgent', label: 'Urgent', icon: 'priorityUrgent' },
  { id: 'high', label: 'High', icon: 'priorityHigh' },
  { id: 'medium', label: 'Medium', icon: 'priorityMedium' },
  { id: 'low', label: 'Low', icon: 'priorityLow' },
] as const

export type PriorityId = typeof PRIORITIES[number]['id']

export interface PriorityIconProps {
  priority?: PriorityId | (string & {})
  size?: number
}

export function PriorityIcon({ priority, size }: PriorityIconProps) {
  const p = PRIORITIES.find(x => x.id === priority) || PRIORITIES[0]
  return <Icon name={p.icon} size={size} />
}
export const priorityLabel = (id: string): string => PRIORITIES.find(x => x.id === id)?.label ?? id
