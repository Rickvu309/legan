import type { AgentSession } from '../../../../shared/index.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'

export type MainWaits = { before: string; after: string }

const waits = (count: number, until: string): MainWaits =>
  count === 1 ? { before: 'A message from ', after: ` waits ${until}` } : { before: `${count} messages from `, after: ` wait ${until}` }

export function mainWaits({ runs, fromMain }: Pick<AgentSession, 'runs' | 'fromMain'>): MainWaits[] {
  if (!fromMain || !isLive(latestRun({ runs }))) return []
  const { next, later } = fromMain
  return [...(next ? [waits(next, 'for the next step.')] : []), ...(later ? [waits(later, 'until this work is done.')] : [])]
}
