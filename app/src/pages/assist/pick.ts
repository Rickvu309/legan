import type { AgentId, SourcePick } from '../../../../shared/index.ts'

export type Touched = { agent: AgentId; model: string | null }

type Ran = { agent?: AgentId | undefined; asked: string | null; source: string | null }

export const startPick = (touched: Touched | null | undefined): SourcePick | null => (touched ? { agent: touched.agent, model: touched.model } : null)

export function followUpPick(ran: Ran | null, sessionModel: string | null | undefined, touched: Touched | null = null): SourcePick | null {
  if (touched && touched.agent !== ran?.agent) return startPick(touched)
  const model = touched?.model ?? sessionModel
  if (!ran?.agent || !model || model === ran.asked) return null
  return ran.source ? { source: ran.source, model } : { agent: ran.agent, model }
}
