// Status: where an issue is in its life, shown as a round icon.
import { Icon } from '../../../icons/Icon.jsx'

export const STATUSES = [
  { id: 'backlog', label: 'Backlog', icon: 'statusBacklog' },
  { id: 'todo', label: 'Todo', icon: 'statusTodo' },
  { id: 'in-progress', label: 'In Progress', icon: 'statusInProgress' },
  { id: 'in-review', label: 'In Review', icon: 'statusInReview' },
  { id: 'done', label: 'Done', icon: 'statusDone' },
  { id: 'canceled', label: 'Canceled', icon: 'statusCanceled' },
]

export function StatusIcon({ status, size }) {
  const s = STATUSES.find(x => x.id === status) || STATUSES[1]
  return <Icon name={s.icon} size={size} />
}
export const statusLabel = id => STATUSES.find(x => x.id === id)?.label ?? id
