// Status: where an issue is in its life, shown as a round icon.
import { Icon } from '../../../icons/Icon.jsx'

// color: the status's hue, for a tint behind its group (Linear's group header gradient).
// Triage holds requests that arrived from outside (email, Telegram) until someone accepts or declines them.
export const STATUSES = [
  { id: 'triage', label: 'Triage', icon: 'statusTriage', color: 'var(--status-triage)' },
  { id: 'backlog', label: 'Backlog', icon: 'statusBacklog', color: 'var(--status-backlog)' },
  { id: 'todo', label: 'Todo', icon: 'statusTodo', color: 'var(--status-todo)' },
  { id: 'in-progress', label: 'In Progress', icon: 'statusInProgress', color: 'var(--pending)' },
  { id: 'in-review', label: 'In Review', icon: 'statusInReview', color: 'var(--review)' },
  { id: 'done', label: 'Done', icon: 'statusDone', color: 'var(--accent)' },
  { id: 'canceled', label: 'Canceled', icon: 'statusCanceled', color: 'var(--status)' },
]

export function StatusIcon({ status, size }) {
  const s = STATUSES.find(x => x.id === status) || STATUSES.find(x => x.id === 'todo')
  return <Icon name={s.icon} size={size} />
}
export const statusLabel = id => STATUSES.find(x => x.id === id)?.label ?? id
