import type { AgentId, SourcePick } from '../../../../shared/index.ts'
import { isAddress } from '../../lib/accounts/accounts.ts'

export type Touched = { agent: AgentId; model: string | null; machine?: string | null | undefined }

type Ran = { agent?: AgentId | undefined; asked: string | null; source: string | null }

export const startPick = (touched: Touched | null | undefined): SourcePick | null => touched
  ? { agent: touched.agent, model: touched.model, ...(touched.machine && { machine: touched.machine }) }
  : null

export function followUpPick(ran: Ran | null, sessionModel: string | null | undefined, touched: Touched | null = null): SourcePick | null {
  if (touched && (touched.machine || touched.agent !== ran?.agent)) return startPick(touched)
  if (isAddress(ran?.source)) return null
  const model = touched?.model ?? sessionModel
  if (!ran?.agent || !model || model === ran.asked) return null
  return ran.source ? { source: ran.source, model } : { agent: ran.agent, model }
}
