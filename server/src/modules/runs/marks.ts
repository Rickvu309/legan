import { isHubKey } from '../machines/index.ts'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { Mark, PickedAccount } from './accountOrder.ts'
import type { Bound } from './rule.ts'

export type Marked = { bound?: Bound | null; work?: WorkSpec | null; picked_account: PickedAccount | null }

export const isBrought = ({ bound, work }: Pick<Marked, 'bound' | 'work'>): boolean => !!bound?.brought || (work?.action === 'build' && !!work.byOrder)

export const markOf = (row: Marked): Mark => ({ ...(isBrought(row) && { brought: true }), ...(row.picked_account && { picked: row.picked_account }), ...(row.bound?.named && { named: row.bound.named }) })

export const accountOf = ({ source, bound }: Pick<Marked, 'bound'> & { source: string | null }): { account?: string } => (isHubKey(source) && bound?.account !== undefined ? { account: bound.account } : {})
