import type { AgentId } from '../../../../shared/index.ts'
import type { RunId, Tx } from '../../platform/index.ts'
import type { ToolsGap } from '../../platform/holders/toolsGap.ts'
import { lacksText, OUTSIDE_AND_WEB, saysNoTools, saysToolsGap, type Lacks } from './gaps.ts'

export type ToolsOff = { lacks: Lacks[]; computer: string; command?: true; gap?: ToolsGap; reason?: string; closed?: 'now' | 'before' }

const REASON = /^[a-z][a-z0-9_]{0,31}$/

export function heardToolsOff(kept: ToolsOff | null, told: unknown): ToolsOff | null {
  if (!kept?.lacks.length || typeof told !== 'string') return kept
  return { ...kept, reason: REASON.test(told) ? told : 'unknown' }
}

export function saysToolsOff(off: ToolsOff | null, agent: AgentId): string | null {
  if (!off) return null
  const why = off.gap ? saysToolsGap(off.gap, agent, off.computer, off.command) : off.reason ? saysNoTools(off.reason, agent, off.computer, off.command) : null
  return [off.lacks.length > 0 && why && `${lacksText(off.lacks)} ${why}`, off.closed === 'now' && OUTSIDE_AND_WEB.text].filter(Boolean).join(' ') || null
}

export async function wasClosed(tx: Tx, run: RunId): Promise<boolean> {
  const { rows } = await tx.query<{ closed: boolean }>(
    `select before.tools_off ? 'closed' as closed from runs_runs now join runs_runs before on before.account_id = now.account_id and before.session_id = now.session_id and before.n < now.n and before.turn is null
     where now.id = $1 order by before.n desc limit 1`, [run])
  return !!rows[0]?.closed
}
