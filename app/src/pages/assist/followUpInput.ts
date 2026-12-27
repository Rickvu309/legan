import type { AgentId, AgentSession, SourcePick } from '../../../../shared/index.ts'
import { splitQuote, withQuote } from './kit/quote.ts'

type SentFile = { fileId?: string | null; name?: string }
type FollowUpSession = Pick<AgentSession, 'id'> & { issue?: string | null; project?: string | null; agent?: AgentId; model?: string | null }
type FollowUpRun = { agent?: AgentId; model?: string | null }
export type QuotedFrom = { runId?: string | undefined; documentId?: string | undefined }
export type QuoteSource = { run?: string; document?: string }
type FollowUp = {
  session: FollowUpSession
  run?: FollowUpRun | null
  requestId: string
  documentId: string | null
  message: string | null
  quote?: QuotedFrom | null | undefined
  machineId: string
  sources?: readonly (string | null | undefined)[] | null
  files?: readonly (SentFile | null | undefined)[] | null
  pick?: SourcePick | null
  factory?: { record: string | null } | null | undefined
  tool?: { id: string; template?: string } | null | undefined
}

export const sentFileIds = (files: readonly (SentFile | null | undefined)[] | null | undefined): { fileId: string }[] => (files ?? []).filter((f): f is SentFile & { fileId: string } => !!f?.fileId).map(f => ({ fileId: f.fileId }))

export const quotedFrom = (quote: QuotedFrom | null | undefined): { quote?: QuoteSource } =>
  (quote?.runId ? { quote: { run: quote.runId } } : quote?.documentId ? { quote: { document: quote.documentId } } : {})

const carriedInput = (sources: FollowUp['sources'], files: FollowUp['files'], documentId: string | null = null): { sources?: string[]; files?: { fileId: string }[] } => {
  const ids = [...new Set((sources ?? []).filter((id): id is string => !!id && id !== documentId))]
  const sent = sentFileIds(files)
  return { ...(ids.length > 0 && { sources: ids }), ...(sent.length > 0 && { files: sent }) }
}

export const answerInput = ({ requestId, text, quote, sources, files }: Pick<FollowUp, 'requestId' | 'quote' | 'sources' | 'files'> & { text: string }) => ({ requestId, text, ...quotedFrom(quote), ...carriedInput(sources, files) })

export function followUpInput({ session, run, requestId, documentId, message, quote, machineId, sources = [], files = [], factory = null, pick = null, tool = null }: FollowUp) {
  return {
    requestId, sessionId: session.id, issueId: session.issue ?? null, documentId,
    projectId: session.project ?? null, message, agent: pick?.agent ?? run?.agent ?? session.agent ?? 'claude', model: pick ? pick.model ?? null : session.model ?? run?.model ?? null, machineId,
    ...carriedInput(sources, files, documentId),
    ...quotedFrom(quote),
    ...(factory && { factory }),
    ...(tool && { tool }),
    ...(pick && { pick }),
  }
}

export type ReplyAdded = { text: string; quote?: (QuotedFrom & { label: string; text: string }) | null | undefined; sources?: string[] | undefined; files?: unknown[] | undefined }
type Waiting = { requestId: string; message: string | null; quote?: QuoteSource; sources?: string[]; files?: unknown[] }

export function withReplyAdded<Input extends Waiting>(input: Input, { text, quote = null, sources = [], files = [] }: ReplyAdded, requestId: string): Input {
  const first = input.message?.trim() ?? ''
  const join = (reply: string) => (text === first ? first : [first, reply].filter(Boolean).join('\n\n'))
  const message = splitQuote(first) ? join(withQuote(quote, text)) : withQuote(quote, join(text))
  const known = new Set(((input.files ?? []) as SentFile[]).map(file => file.fileId))
  const added = (files as SentFile[]).filter(file => !known.has(file.fileId)).map(({ fileId, name }) => ({ fileId, ...(name && { name }) }))
  const more = sources.filter(id => !input.sources?.includes(id))
  if (text === first && !quote && !added.length && !more.length) return input
  return {
    ...input, requestId, message,
    ...(!splitQuote(first) && quotedFrom(quote)),
    ...(more.length > 0 && { sources: [...(input.sources ?? []), ...more] }),
    ...(added.length > 0 && { files: [...(input.files ?? []), ...added] }),
  }
}
