import type { Milestone } from '../../../../shared/index.ts'
import { removals } from '../../lib/restore/index.ts'

export const rememberMilestone = removals<Milestone>(item => item.id)
