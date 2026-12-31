import { isHubKey } from '../machines/index.ts'
import type { SourceReason, WorkSpec } from '../../../../shared/index.ts'
import type { Mark } from './accountOrder.ts'
import type { Bound } from './rule.ts'

export type Marked = { bound?: Bound | null; work?: WorkSpec | null; source_reason?: SourceReason | null }

export const isBrought = ({ bound, work }: Marked): boolean => !!bound?.brought || (work?.action === 'build' && !!work.byOrder)

export const isUsual = ({ bound, source_reason: reason }: Marked): boolean => !!bound?.usual || reason === 'default_agent' || !!bound?.hubBecause

export const markOf = (row: Marked): Mark => (isBrought(row) ? { brought: true } : isUsual(row) ? { usual: true } : {})

export const accountOf = ({ source, bound }: Marked & { source: string | null }): { account?: string } => (isHubKey(source) && bound?.account !== undefined ? { account: bound.account } : {})
