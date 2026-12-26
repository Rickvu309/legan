import { useMemo } from 'react'
import type { RefObject } from 'react'
import { getState, update, useStore } from '../../lib/store.ts'
import type { DraftKey } from './drafts.ts'
import { saveDraft } from '../../lib/drafts.ts'
import type { Touched } from './pick.ts'
import { withQuote } from './kit/quote.ts'
import { offline } from './online.ts'
import type { hostedRuns } from './sessions.ts'
import type { AppState } from '../../lib/store.ts'
import { elsewhereNow } from './pendingWork.ts'
import { holdWhileSending } from './sendLock.ts'
import { extrasOf, keepExtras } from './keptExtras.ts'
import { markSent, unmarkSent } from './sentAgain.ts'
import { newTrip } from './saveBeforeRun.ts'
import type { Trip } from './saveBeforeRun.ts'

type PendingReply = NonNullable<AppState['pendingReplies']>[string]

type Quote = NonNullable<PendingReply['quote']>

type Carried = { tool?: { id: string; template?: string } | undefined; touched?: Touched | undefined; files?: { fileId: string; name?: string }[] | undefined; sources?: string[] | undefined; documentId?: string | null | undefined; answers?: string | undefined; past?: string | undefined }

type Reply = PendingReply & { with?: Carried | undefined }

type ReplyCall = (trip: Trip) => unknown

type Outcome = { sent: boolean; run?: unknown }

type Flight = { trip: Trip; outcome: Promise<Outcome> }

type Failure = { status?: number; network?: boolean; code?: string; message?: string } | null | undefined

type Arrival = { id: string; requestId?: string | undefined }

type Arrivals = { activities: readonly Arrival[]; runs: readonly Arrival[] }

type ReplyPrompt = { id: string; requestId: string; at: string; type: 'prompt'; body: string; files?: string[]; reply: string; reason: string | null; note: string | null }

type ReplySegment = { key: string; run: null; activities: ReplyPrompt[] }

type ScriptedRuns = ReturnType<typeof hostedRuns>

export const replyDraftKey = (id: string): DraftKey => `session:${id}`
const unsentKey = (id: string): DraftKey => `session:${id}:unsent`

export const REPLY_REASON = { offline: 'You’re offline.', problem: 'Legan had a problem.', stopped: 'You stopped it.', unsure: 'Legan may already have this. If so, it’s stopped as soon as it shows up.' }

const REFUSED = { stopped: 'This work was stopped, so Legan didn’t start it again.', past: 'Legan is no longer waiting for this answer.' }

type Runs = { runs: readonly { id: string; state: string }[] }

export function whyRefused({ runs }: Runs, reply: Reply | null): string | null {
  if (reply?.reason !== 'refused') return null
  const last = runs.at(-1)
  return last?.state === 'stopped' && last.id === reply.with?.answers ? REFUSED.stopped : REFUSED.past
}

export function meetsNewQuestion({ runs }: Runs, reply: Reply | null): boolean {
  const last = runs.at(-1)
  const meant = reply?.with?.answers ?? reply?.with?.past
  return !!meant && last?.state === 'waiting_input' && last.id !== meant
}

const calls = new Map<string, ReplyCall>()

const flights = new Map<string, Flight>()

const replyBoxes = new Map<string, RefObject<HTMLElement | null>>()

export function holdReplyBox(id: string, box: RefObject<HTMLElement | null>): () => void {
  replyBoxes.set(id, box)
  return () => { if (replyBoxes.get(id) === box) replyBoxes.delete(id) }
}

export const focusReply = (id: string): void => replyBoxes.get(id)?.current?.querySelector('textarea')?.focus()

const setReply = (id: string, fn: (reply: Reply | undefined) => Reply | null | undefined): void => update(s => {
  const next = { ...s.pendingReplies }
  const value = fn(next[id] as Reply | undefined)
  if (value) next[id] = value
  else delete next[id]
  return { pendingReplies: next }
})

const draftOf = (id: string): string => getState().composerDrafts?.[replyDraftKey(id)] ?? ''

const keptReason = ({ reason }: Pick<Reply, 'reason'>): string | null => (reason === 'stopped' || reason === 'unsure' || reason === 'refused' ? reason : null)

const keepUnsent = (id: string, reply: Reply | null): void => saveDraft(unsentKey(id), reply ? JSON.stringify({ requestId: reply.requestId, text: reply.text, quote: reply.quote ?? null, at: reply.at, with: reply.with, reason: keptReason(reply) }) : '')

function savedReply(saved: string | null | undefined): Reply | null {
  if (!saved) return null
  try {
    const reply = JSON.parse(saved)
    return typeof reply?.requestId === 'string' && typeof reply.text === 'string' ? { ...reply, state: 'failed', reason: keptReason(reply), saved: true } : null
  } catch {
    return null
  }
}

const stopsKey = (id: string): DraftKey => `session:${id}:stop:unsent`
const MOST_STOPS = 5
const readStops = (saved: string | undefined): string[] => {
  try {
    const list: unknown = JSON.parse(saved ?? '[]')
    return Array.isArray(list) ? list.filter(stop => typeof stop === 'string') : []
  } catch {
    return []
  }
}
const stopsOf = (id: string): string[] => readStops(getState().composerDrafts?.[stopsKey(id)])
function keepStops(id: string, stops: readonly string[]): void {
  if (stops.length || stopsOf(id).length) saveDraft(stopsKey(id), stops.length ? JSON.stringify(stops.slice(-MOST_STOPS)) : '')
}

function addStop(id: string, requestId: string): void {
  unmarkSent(requestId)
  keepStops(id, [...stopsOf(id).filter(stop => stop !== requestId), requestId])
}

export function dropStop(id: string, requestId: string): void {
  const stops = stopsOf(id)
  if (stops.includes(requestId)) keepStops(id, stops.filter(stop => stop !== requestId))
}

const STOPS = /^session:([^:]+):stop:unsent$/
export const keptStops = ({ composerDrafts }: Partial<Pick<AppState, 'composerDrafts'>>): [string, string[]][] => Object.entries(composerDrafts ?? {}).flatMap(([key, saved]) => {
  const id = STOPS.exec(key)?.[1]
  return id ? [[id, readStops(saved)]] : []
})

const sameQuote = (a: Quote | null | undefined, b: Quote | null | undefined): boolean => !!a && a.text === b?.text && a.label === b.label

function dropQuote(id: string, quote: Quote | null | undefined): void {
  if (sameQuote(quote, extrasOf(replyDraftKey(id)).quote)) keepExtras(replyDraftKey(id), { quote: null })
}

const SAYS_WHY: ReadonlySet<string> = new Set(['document_unsaved', 'file_not_found', 'factory_off', 'issue_private', 'document_over_limit', 'session_busy'])

function attempt(id: string, { requestId, text, quote = null, with: carried }: Asked): Promise<boolean> {
  const call = calls.get(requestId)
  const reply: Reply = { requestId, text, quote, at: getState().pendingReplies?.[id]?.at ?? new Date().toISOString(), state: 'sending', ...(carried && { with: carried }) }
  const trip = newTrip()
  markSent(requestId)
  dropStop(id, requestId)
  dropQuote(id, quote)
  setReply(id, () => reply)
  keepUnsent(id, reply)
  if (draftOf(id).trim() === text) saveDraft(replyDraftKey(id), '')
  const mine = (change: (p: Reply) => Reply) => setReply(id, p => (p?.requestId === requestId ? change(p) : p))
  const outcome = new Promise(resolve => resolve(call?.(trip))).then(
    (run): Outcome => {
      calls.delete(requestId)
      mine(p => ({ ...p, state: p.state === 'stopping' ? 'stopping' : 'sent' }))
      keepUnsent(id, null)
      return { sent: true, run }
    },
    (error: Failure): Outcome => {
      const stopped = trip.cancelled || getState().pendingReplies?.[id]?.state === 'stopping'
      const unsure = stopped && trip.left && (!error?.status || error.status >= 500)
      if (unsure) addStop(id, requestId)
      const refused = !stopped && error?.code === 'not_waiting'
      if (refused) calls.delete(requestId)
      const reason = unsure ? 'unsure' : stopped ? 'stopped' : refused ? 'refused' : offline() || error?.network ? 'offline' : 'problem'
      const note = !stopped && error && SAYS_WHY.has(error.code ?? '') ? error.message : null
      mine(p => ({ ...p, state: 'failed', reason, note }))
      if ((stopped || refused) && getState().pendingReplies?.[id]?.requestId === requestId) keepUnsent(id, { ...reply, reason })
      return { sent: false }
    },
  )
  flights.set(id, { trip, outcome })
  holdWhileSending(requestId, outcome)
  return outcome.then(({ sent }) => sent)
}

type Asked = Pick<Reply, 'requestId' | 'text' | 'quote' | 'with'>

export function sendReply(id: string, asked: Asked, call: ReplyCall): Promise<boolean> {
  calls.set(asked.requestId, call)
  return attempt(id, asked)
}

export function retryReply(id: string): Promise<boolean> | null {
  const reply = getState().pendingReplies?.[id] as Reply | undefined
  if (reply?.state !== 'failed' || !calls.has(reply.requestId)) return null
  return attempt(id, reply)
}

export function haltReply(id: string): Promise<Outcome> | null {
  const flight = flights.get(id)
  if (!flight) return null
  if (flight.trip.left) setReply(id, p => (p ? { ...p, state: 'stopping' } : p))
  else flight.trip.cancel()
  return flight.outcome
}

export const unhaltReply = (id: string): void => setReply(id, p => (p?.state === 'stopping' ? { ...p, state: 'sent' } : p))

export const unsentReply = (id: string): Reply | null => savedReply(getState().composerDrafts?.[unsentKey(id)])

export function discardReply(id: string): void {
  const reply = getState().pendingReplies?.[id]
  if (reply) calls.delete(reply.requestId)
  dropQuote(id, (reply ?? unsentReply(id))?.quote)
  setReply(id, () => null)
  keepUnsent(id, null)
}

export function editReply(id: string): void {
  const reply = unsentReply(id)
  if (!reply) return
  const box = replyDraftKey(id)
  const held = extrasOf(box).quote
  const words = reply.quote && held && !sameQuote(reply.quote, held) ? withQuote(reply.quote, reply.text) : reply.text
  const standing = draftOf(id)
  saveDraft(box, standing.trim() ? `${words}\n\n${standing}` : words)
  if (reply.quote && !held) keepExtras(box, { quote: reply.quote })
  calls.delete(reply.requestId)
  setReply(id, () => null)
  keepUnsent(id, null)
}

export const arrived = (session: Arrivals, reply: Pick<Reply, 'requestId'>): boolean => session.activities.some(a => a.requestId === reply.requestId) || session.runs.some(r => r.requestId === reply.requestId)

export const replyWaiting = (session: Arrivals | null | undefined, reply: Reply | null | undefined): boolean => !!reply && !!session && !arrived(session, reply)

export const replyInFlight = (session: Arrivals | null | undefined, reply: Reply | null | undefined): boolean => replyWaiting(session, reply) && reply!.state !== 'failed'

const sentElsewhere = (reply: Reply | null, busy: ReadonlySet<string>): Reply | null => (reply && busy.has(reply.requestId) ? { ...reply, state: 'elsewhere' } : reply)

const KEPT = /^session:([^:]+):unsent$/
export const keptReplies = ({ composerDrafts }: Partial<Pick<AppState, 'composerDrafts'>>): [string, Reply][] => Object.entries(composerDrafts ?? {}).flatMap(([key, saved]) => {
  const id = KEPT.exec(key)?.[1]
  const reply = id ? savedReply(saved) : null
  return id && reply ? [[id, reply]] : []
})

export const forgetReply = (id: string): void => keepUnsent(id, null)

export const usePendingReply = (session: (Arrivals & { id: string }) | null | undefined): Reply | null => {
  const pending = useStore(s => (session ? s.pendingReplies?.[session.id] ?? null : null))
  const saved = useStore(s => (session ? s.composerDrafts?.[unsentKey(session.id)] ?? null : null))
  const busy = useStore(elsewhereNow)
  const reply = useMemo(() => pending ?? sentElsewhere(savedReply(saved), busy), [pending, saved, busy])
  return replyWaiting(session, reply) ? reply : null
}

export const useReplySending = (session: (Arrivals & { id: string }) | null | undefined): boolean => replyInFlight(session, usePendingReply(session))

export const keyOf = (item: { requestId?: string | undefined; id: string }): string => item.requestId ?? item.id

export function withReply<S>(segments: S[], reply: Reply | null | undefined): (S | ReplySegment)[] {
  if (!reply) return segments
  const names = (reply.with?.files ?? []).flatMap(file => file.name ?? [])
  const prompt: ReplyPrompt = { id: reply.requestId, requestId: reply.requestId, at: reply.at, type: 'prompt', body: withQuote(reply.quote, reply.text), ...(names.length > 0 && { files: names }), reply: reply.state, reason: reply.reason ?? null, note: reply.note ?? null }
  return [...segments, { key: reply.requestId, run: null, activities: [prompt] }]
}

let scripted: ScriptedRuns = null
export const scriptRuns = (runs: ScriptedRuns): void => { scripted = runs }
export const scriptedRuns = (): ScriptedRuns => scripted
