import type { AgentId, AgentSession, SourcePick } from '../../../../shared/index.ts'

type SentFile = { fileId?: string | null; name?: string }
type FollowUpSession = Pick<AgentSession, 'id'> & { issue?: string | null; project?: string | null; agent?: AgentId; model?: string | null }
type FollowUpRun = { agent?: AgentId; model?: string | null }
type FollowUp = {
  session: FollowUpSession
  run?: FollowUpRun | null
  requestId: string
  documentId: string | null
  message: string | null
  machineId: string
  sources?: readonly (string | null | undefined)[] | null
  files?: readonly (SentFile | null | undefined)[] | null
  pick?: SourcePick | null
  factory?: { record: string | null } | null | undefined
  tool?: { id: string; template?: string } | null | undefined
}

export const sentFileIds = (files: readonly (SentFile | null | undefined)[] | null | undefined): { fileId: string }[] => (files ?? []).filter((f): f is SentFile & { fileId: string } => !!f?.fileId).map(f => ({ fileId: f.fileId }))

export function followUpInput({ session, run, requestId, documentId, message, machineId, sources = [], files = [], factory = null, pick = null, tool = null }: FollowUp) {
  const ids = [...new Set((sources ?? []).filter((id): id is string => !!id && id !== documentId))]
  const sent = sentFileIds(files)
  return {
    requestId, sessionId: session.id, issueId: session.issue ?? null, documentId,
    projectId: session.project ?? null, message, agent: pick?.agent ?? run?.agent ?? session.agent ?? 'claude', model: pick ? pick.model ?? null : session.model ?? run?.model ?? null, machineId,
    ...(ids.length > 0 && { sources: ids }),
    ...(sent.length > 0 && { files: sent }),
    ...(factory && { factory }),
    ...(tool && { tool }),
    ...(pick && { pick }),
  }
}
