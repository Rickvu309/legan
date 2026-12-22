import { useMemo } from 'react'
import type { RefObject } from 'react'
import { getState, update, useStore } from '../../lib/store.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { withQuote } from './quote.ts'
import { offline } from './online.ts'
import type { hostedRuns } from './sessions.ts'
import type { AppState } from '../../lib/store.ts'

type Reply = NonNullable<AppState['pendingReplies']>[string]

type Quote = NonNullable<Reply['quote']>

type ReplyCall = () => unknown

type Failure = { network?: boolean; code?: string; message?: string } | null | undefined

type Arrival = { id: string; requestId?: string | undefined }

type Arrivals = { activities: readonly Arrival[]; runs: readonly Arrival[] }

type ReplyPrompt = { id: string; requestId: string; at: string; type: 'prompt'; body: string; reply: string; reason: string | null; note: string | null }

type ReplySegment = { key: string; run: null; activities: ReplyPrompt[] }

type ScriptedRuns = ReturnType<typeof hostedRuns>

export const replyDraftKey = (id: string): string => `session:${id}`
const unsentKey = (id: string): string => `session:${id}:unsent`

export const REPLY_REASON = { offline: 'You’re offline.', problem: 'Legan had a problem.' }

const calls = new Map<string, ReplyCall>()

const replyBoxes = new Map<string, RefObject<HTMLElement | null>>()

export function holdReplyBox(id: string, box: RefObject<HTMLElement | null>): () => void {
  replyBoxes.set(id, box)
  return () => { if (replyBoxes.get(id) === box) replyBoxes.delete(id) }
}

export const focusReply = (id: string): void => replyBoxes.get(id)?.current?.querySelector('textarea')?.focus()

const setReply = (id: string, fn: (reply: Reply | undefined) => Reply | null | undefined): void => update(s => {
  const next = { ...s.pendingReplies }
  const value = fn(next[id])
  if (value) next[id] = value
  else delete next[id]
  return { pendingReplies: next }
})

const draftOf = (id: string): string => getState().composerDrafts?.[replyDraftKey(id)] ?? ''

const keepUnsent = (id: string, reply: Reply | null): void => saveDraft(unsentKey(id), reply ? JSON.stringify({ requestId: reply.requestId, text: reply.text, quote: reply.quote ?? null, at: reply.at }) : '')

function savedReply(saved: string | null | undefined): Reply | null {
  if (!saved) return null
  try {
    const reply = JSON.parse(saved)
    return typeof reply?.requestId === 'string' && typeof reply.text === 'string' ? { ...reply, state: 'failed', reason: null, saved: true } : null
  } catch {
    return null
  }
}

function attempt(id: string, requestId: string, text: string, quote: Quote | null): Promise<boolean> {
  const call = calls.get(requestId)
  const reply: Reply = { requestId, text, quote, at: getState().pendingReplies?.[id]?.at ?? new Date().toISOString(), state: 'sending' }
  setReply(id, () => reply)
  keepUnsent(id, reply)
  if (draftOf(id).trim() === text) saveDraft(replyDraftKey(id), '')
  return new Promise(resolve => resolve(call?.())).then(
    () => {
      calls.delete(requestId)
      setReply(id, p => p?.requestId === requestId ? { ...p, state: 'sent' } : p)
      keepUnsent(id, null)
      return true
    },
    (error: Failure) => {
      const reason = offline() || error?.network ? 'offline' : 'problem'
      const note = error?.code === 'document_unsaved' ? error.message : null
      setReply(id, p => p?.requestId === requestId ? { ...p, state: 'failed', reason, note } : p)
      return false
    },
  )
}

export function sendReply(id: string, { requestId, text, quote = null }: { requestId: string; text: string; quote?: Quote | null | undefined }, call: ReplyCall): Promise<boolean> {
  calls.set(requestId, call)
  return attempt(id, requestId, text, quote)
}

export function retryReply(id: string): Promise<boolean> | null {
  const reply = getState().pendingReplies?.[id]
  if (reply?.state !== 'failed' || !calls.has(reply.requestId)) return null
  return attempt(id, reply.requestId, reply.text, reply.quote ?? null)
}

export const unsentReply = (id: string): Reply | null => savedReply(getState().composerDrafts?.[unsentKey(id)])

export function discardReply(id: string): void {
  const reply = getState().pendingReplies?.[id]
  if (reply) calls.delete(reply.requestId)
  setReply(id, () => null)
  keepUnsent(id, null)
}

const arrived = (session: Arrivals, reply: Pick<Reply, 'requestId'>): boolean => session.activities.some(a => a.requestId === reply.requestId) || session.runs.some(r => r.requestId === reply.requestId)

export const replyWaiting = (session: Arrivals | null | undefined, reply: Reply | null | undefined): boolean => !!reply && !!session && !arrived(session, reply)

export const replyInFlight = (session: Arrivals | null | undefined, reply: Reply | null | undefined): boolean => replyWaiting(session, reply) && reply!.state !== 'failed'

export const usePendingReply = (session: (Arrivals & { id: string }) | null | undefined): Reply | null => {
  const pending = useStore(s => (session ? s.pendingReplies?.[session.id] ?? null : null))
  const saved = useStore(s => (session ? s.composerDrafts?.[unsentKey(session.id)] ?? null : null))
  const reply = useMemo(() => pending ?? savedReply(saved), [pending, saved])
  return replyWaiting(session, reply) ? reply : null
}

export const useReplySending = (session: (Arrivals & { id: string }) | null | undefined): boolean => replyInFlight(session, usePendingReply(session))

export const keyOf = (item: { requestId?: string | undefined; id: string }): string => item.requestId ?? item.id

export function withReply<S>(segments: S[], reply: Reply | null | undefined): (S | ReplySegment)[] {
  if (!reply) return segments
  const prompt: ReplyPrompt = { id: reply.requestId, requestId: reply.requestId, at: reply.at, type: 'prompt', body: withQuote(reply.quote, reply.text), reply: reply.state, reason: reply.reason ?? null, note: reply.note ?? null }
  return [...segments, { key: reply.requestId, run: null, activities: [prompt] }]
}

let scripted: ScriptedRuns = null
export const scriptRuns = (runs: ScriptedRuns): void => { scripted = runs }
export const scriptedRuns = (): ScriptedRuns => scripted
