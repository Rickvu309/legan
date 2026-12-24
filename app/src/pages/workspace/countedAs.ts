import type { ProjectCounts } from '../../../../shared/index.ts'

export function countedAs(status: string | null): keyof ProjectCounts | null {
  if (status === 'canceled') return null
  if (status === 'done') return 'done'
  return status === 'in-progress' || status === 'in-review' ? 'active' : 'todo'
}
