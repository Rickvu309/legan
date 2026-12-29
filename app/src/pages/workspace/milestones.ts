import type { Milestone } from '../../../../shared/index.ts'
import { restoreOne } from '../../lib/restore/index.ts'

export function restoreMilestone(before: Milestone[], removed: Milestone, current: Milestone[]) {
  return restoreOne(before, removed, current, milestone => milestone.id)
}
