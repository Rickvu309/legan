import { Icon } from '../../../icons/Icon.tsx'

export const STATUSES = [
  { id: 'triage', label: 'Triage', icon: 'statusTriage', color: 'var(--status-triage)' },
  { id: 'backlog', label: 'Backlog', icon: 'statusBacklog', color: 'var(--status-backlog)' },
  { id: 'todo', label: 'Todo', icon: 'statusTodo', color: 'var(--status-todo)' },
  { id: 'in-progress', label: 'In Progress', icon: 'statusInProgress', color: 'var(--pending)' },
  { id: 'in-review', label: 'In Review', icon: 'statusInReview', color: 'var(--review)' },
  { id: 'done', label: 'Done', icon: 'statusDone', color: 'var(--accent-dot)' },
  { id: 'canceled', label: 'Canceled', icon: 'statusCanceled', color: 'var(--status)' },
] as const

export type StatusId = typeof STATUSES[number]['id']

export interface StatusIconProps {
  status?: StatusId | (string & {})
  size?: number
}

export function StatusIcon({ status, size }: StatusIconProps) {
  const s = STATUSES.find(x => x.id === status) || STATUSES.find(x => x.id === 'todo')!
  return <Icon name={s.icon} size={size} />
}
export const statusLabel = (id: string): string => STATUSES.find(x => x.id === id)?.label ?? id
