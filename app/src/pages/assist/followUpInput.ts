import type { AgentId, AgentSession, SourcePick } from '../../../../shared/index.ts'
import { firstAble } from '../../lib/agent/computer.ts'
import { splitQuote, withQuote } from './kit/quote.ts'

type SentFile = { fileId?: string | null; name?: string }
type FollowUpSession = Pick<AgentSession, 'id'> & { issue?: string | null; project?: string | null; agent?: AgentId; model?: string | null }
type FollowUpRun = { agent?: AgentId; model?: string | null }
export type QuotedFrom = { runId?: string | undefined; documentId?: string | undefined }
export type QuoteSource = { run?: string; document?: string }
export type Picks = { addedByHand?: string[] | undefined }
type Sources = Picks & { sources?: string[] | undefined }

export function picked(sources: string[] = [], addedByHand: string[] = []): Picks {
  const ids = [...new Set(addedByHand.filter(id => sources.includes(id)))]
  return ids.length ? { addedByHand: ids } : {}
}

export function joinedSources(...parts: Sources[]) {
  const sources = [...new Set(parts.flatMap(part => part.sources ?? []))]
  const addedByHand = parts.flatMap(part => picked(part.sources, part.addedByHand).addedByHand ?? [])
  return { sources, ...picked(sources, addedByHand) }
}

type FollowUp = Picks & {
  session: FollowUpSession
  run?: FollowUpRun | null
  requestId: string
  documentId: string | null
  message: string | null
  quote?: QuotedFrom | null | undefined
  quoted?: readonly QuotedFrom[] | undefined
  machineId: string
  sources?: readonly (string | null | undefined)[] | null
  files?: readonly (SentFile | null | undefined)[] | null
  pick?: SourcePick | null
  factory?: { record: string | null } | null | undefined
  tool?: { id: string; template?: string } | null | undefined
}

export const sentFileIds = (files: readonly (SentFile | null | undefined)[] | null | undefined): { fileId: string }[] => (files ?? []).filter((f): f is SentFile & { fileId: string } => !!f?.fileId).map(f => ({ fileId: f.fileId }))

export const quotesIn = (text: string): string[] => text.split('\n').flatMap((line, i, all) => {
  if (all[i - 1]?.trim() || !splitQuote(`${line}\n\n.`)) return []
  const end = all.findIndex((next, at) => at > i && !next.startsWith('>'))
  return [all.slice(i, end < 0 ? undefined : end).join('\n')]
})

export const hasQuote = (text: string): boolean => quotesIn(text).length > 0

const sourceOf = ({ runId, documentId }: QuotedFrom): QuoteSource => (runId ? { run: runId } : documentId ? { document: documentId } : {})

const MOST_QUOTED = 50

function sourcesIn(...from: (QuoteSource | QuoteSource[] | null | undefined)[]): { quote?: QuoteSource | QuoteSource[] } {
  const each = [...new Map(from.flat().filter(one => !!one).map(one => [JSON.stringify(one), one])).values()]
  if (each.length > MOST_QUOTED) return { quote: {} }
  const [only = {}, ...more] = each
  return more.length > 0 ? { quote: each } : only.run || only.document ? { quote: only } : {}
}

export const quotedFrom = (quote: QuotedFrom | null | undefined, quoted: readonly QuotedFrom[] = []): { quote?: QuoteSource | QuoteSource[] } => sourcesIn(quote && sourceOf(quote), quoted.map(sourceOf))

export const placesSentWith = ({ text, quoted }: Pick<ReplyAdded, 'text' | 'quoted'>): QuotedFrom[] => quoted ?? (hasQuote(text) ? [{}] : [])

export const placesOf = (...from: (QuotedFrom | null | undefined)[]): QuotedFrom[] => from.flatMap(one => (one ? [{ runId: one.runId, documentId: one.documentId }] : []))

const carriedInput = (sources: FollowUp['sources'], files: FollowUp['files'], addedByHand?: string[], documentId: string | null = null) => {
  const ids = [...new Set((sources ?? []).filter((id): id is string => !!id && id !== documentId))]
  const sent = sentFileIds(files)
  return { ...picked(ids, addedByHand), ...(ids.length > 0 && { sources: ids }), ...(sent.length > 0 && { files: sent }) }
}

export const answerInput = ({ requestId, text, quote, quoted, sources, addedByHand, files }: Picks & Pick<FollowUp, 'requestId' | 'quote' | 'quoted' | 'sources' | 'files'> & { text: string }) => ({ requestId, text, ...quotedFrom(quote, quoted), ...carriedInput(sources, files, addedByHand) })

export function followUpInput({ session, run, requestId, documentId, message, quote, quoted, machineId, sources = [], addedByHand, files = [], factory = null, pick = null, tool = null }: FollowUp) {
  return {
    requestId, sessionId: session.id, issueId: session.issue ?? null, documentId,
    projectId: session.project ?? null, message, agent: pick?.agent ?? run?.agent ?? session.agent ?? firstAble('documents'), model: pick ? pick.model ?? null : session.model ?? run?.model ?? null, machineId,
    ...carriedInput(sources, files, addedByHand, documentId),
    ...quotedFrom(quote, quoted),
    ...(factory && { factory }),
    ...(tool && { tool }),
    ...(pick && { pick }),
  }
}

export type ReplyAdded = Picks & { text: string; quote?: (QuotedFrom & { label: string; text: string }) | null | undefined; quoted?: QuotedFrom[] | undefined; sources?: string[] | undefined; files?: unknown[] | undefined }
type Waiting = Picks & { requestId: string; message: string | null; quote?: QuoteSource | QuoteSource[]; sources?: string[]; files?: unknown[] }

export function withReplyAdded<Input extends Waiting>(input: Input, { text, quote = null, quoted = placesSentWith({ text }), sources = [], addedByHand, files = [] }: ReplyAdded, requestId: string): Input {
  const first = input.message?.trim() ?? ''
  const join = (reply: string) => (text === first ? first : [first, reply].filter(Boolean).join('\n\n'))
  const message = splitQuote(first) ? join(withQuote(quote, text)) : withQuote(quote, join(text))
  const known = new Set(((input.files ?? []) as SentFile[]).map(file => file.fileId))
  const added = (files as SentFile[]).filter(file => !known.has(file.fileId)).map(({ fileId, name }) => ({ fileId, ...(name && { name }) }))
  const merged = joinedSources(input, { sources, addedByHand })
  const more = merged.sources.length !== (input.sources?.length ?? 0) || merged.addedByHand?.length !== input.addedByHand?.length
  if (text === first && !quote && !added.length && !more) return input
  return {
    ...input, requestId, message,
    ...sourcesIn(input.quote ?? (hasQuote(first) ? {} : null), quote && sourceOf(quote), quoted.map(sourceOf)),
    ...(more && merged),
    ...(added.length > 0 && { files: [...(input.files ?? []), ...added] }),
  }
}

type Quote = NonNullable<ReplyAdded['quote']>

export function backInBox(late: readonly ReplyAdded[], held: { quote: Quote | null; quoted?: QuotedFrom[] | undefined }, typed: string): { text: string; quote?: Quote | null; quoted?: QuotedFrom[] } {
  const quotes = [...late.map(reply => reply.quote), held.quote].filter(quote => !!quote)
  const inPlace = quotes.length < 2
  const quoted = placesOf(...late.flatMap(reply => [inPlace ? null : reply.quote, ...placesSentWith(reply)]), ...(held.quoted ?? []))
  return {
    text: [...late.map(reply => (inPlace ? reply.text : withQuote(reply.quote, reply.text))), typed].filter(part => part.trim()).join('\n\n'),
    ...(inPlace && { quote: quotes[0] ?? null }),
    ...(quoted.length > 0 && { quoted }),
  }
}
