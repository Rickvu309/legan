import type { AgentId, SourcePick } from '../../../../shared/index.ts'

export type Touched = { agent: AgentId; model: string | null; machine?: string | null | undefined }

type Ran = { agent?: AgentId | undefined; asked: string | null; source: string | null }

export const startPick = (touched: Touched | null | undefined): SourcePick | null => touched
  ? { agent: touched.agent, model: touched.model, ...(touched.machine && { machine: touched.machine }) }
  : null

export function followUpPick(ran: Ran | null, sessionModel: string | null | undefined): SourcePick | null {
  if (!ran?.agent || !sessionModel || sessionModel === ran.asked) return null
  return ran.source ? { source: ran.source, model: sessionModel } : { agent: ran.agent, model: sessionModel }
}
