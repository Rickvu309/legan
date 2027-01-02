import { useMemo } from 'react'
import type { RefObject } from 'react'
import { getState, update, useStore } from '../../lib/store.ts'
import type { DraftKey } from './drafts.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { pendingUndos } from '../../lib/undo/index.ts'
import type { Touched } from './pick.ts'
import { withQuote } from './kit/quote.ts'
import { offline } from './online.ts'
import type { hostedRuns } from './sessions.ts'
import type { AppState } from '../../lib/store.ts'
import type { WaitingAnswer } from '../../../../shared/index.ts'
import { elsewhereNow } from './pendingWork.ts'
import { holdWhileSending } from './sendLock.ts'
import { extrasKey, extrasOf, keepExtras, type Original } from './keptExtras.ts'
import { joinedSources, picked, type Picks, placesOf, placesSentWith, type QuotedFrom } from './followUpInput.ts'
import { joinChoices } from './joinChoices.ts'
import { markSent, unmarkSent } from './sentAgain.ts'
import { filesKey, putBackFiles } from './keptUploads.ts'
import { isLive, latestRun, opensTurn } from '../../lib/agent/agentSession.ts'
import { startedBuilds } from './builds.ts'
import { subagentsOf } from './subagents.ts'
import { forgetWaiting, waitForTurnAfter } from './waitingReplies.ts'
import { newTrip } from './saveBeforeRun.ts'
import { forgetStop } from './waitingActions.ts'
import { forgetText, knowText, nowWaits } from './waitingLine.ts'
import type { Trip } from './saveBeforeRun.ts'

type PendingReply = NonNullable<AppState['pendingReplies']>[string]

type Quote = NonNullable<PendingReply['quote']>

type Carried = Picks & { duringRun?: string | null | undefined; original?: Original | undefined; quoted?: QuotedFrom[] | undefined; tool?: { id: string; template?: string } | undefined; touched?: Touched | undefined; files?: { fileId: string; name?: string }[] | undefined; sources?: string[] | undefined; documentId?: string | null | undefined; insteadOf?: string[] | undefined; answers?: string | undefined; past?: string | undefined; waited?: true | undefined; later?: true | undefined }

type Reply = PendingReply & { with?: Carried | undefined }

type ReplyCall = (trip: Trip) => unknown

type Outcome = { sent: boolean; run?: unknown }

type Flight = { requestId: string; trip: Trip; outcome: Promise<Outcome> }

type Failure = { status?: number; network?: boolean; code?: string; message?: string } | null | undefined

type Arrival = { id: string; requestId?: string | undefined }

type Arrivals = { activities: readonly Arrival[]; runs: readonly Arrival[]; line?: readonly Arrival[] }

type ReplyPrompt = { id: string; requestId: string; at: string; type: 'prompt'; body: string; files?: string[]; reply: string; reason: string | null; note: string | null }

type ReplySegment = { key: string; run: null; activities: ReplyPrompt[] }

type ScriptedRuns = ReturnType<typeof hostedRuns>

export const replyDraftKey = (id: string): DraftKey => `session:${id}`
const unsentKey = (id: string): DraftKey => `session:${id}:unsent`
export const olderKey = (id: string, requestId: string): DraftKey => `session:${id}:kept-${requestId}:unsent`

export const REPLY_REASON = { offline: 'You’re offline.', problem: 'Legan had a problem. Try again.', newer: 'Newer work has started.', stopped: 'You stopped it.', unsure: 'Legan may already have this. If so, it’s stopped as soon as it shows up.', text: 'Only text can be sent here. Remove what you added, then send it again.' }

const REFUSED = { stopped: 'This work was stopped, so Legan didn’t start it again.', past: 'Legan is no longer waiting for this answer.' }

type Runs = { runs: readonly { id: string; state: string; startedAt?: string | undefined }[] }

const meantFor = (reply: Pick<Reply, 'with'> | null | undefined): string | undefined => reply?.with?.answers ?? reply?.with?.past

export function whyRefused({ runs }: Runs, reply: Reply | null): string | null {
  if (reply?.reason !== 'refused') return null
  const last = runs.at(-1)
  return last?.state === 'stopped' && last.id === reply.with?.answers ? REFUSED.stopped : REFUSED.past
}

export function meetsNewQuestion({ runs }: Runs, reply: Reply | null): boolean {
  const last = runs.at(-1)
  if (!reply || reply.with?.tool || last?.state !== 'waiting_input') return false
  if (reply.with?.waited) return true
  const meant = meantFor(reply)
  return meant ? last.id !== meant : !!last.startedAt && Date.parse(last.startedAt) > Date.parse(reply.at)
}

export const needsEdit = (session: Runs, reply: Reply | null): boolean => reply?.reason === 'text' || meetsNewQuestion(session, reply)

const FINAL: ReadonlySet<unknown> = new Set(['refused', 'newer'])

export const isFinal = ({ reason }: Pick<Reply, 'reason'>): boolean => FINAL.has(reason)

const discarded = pendingUndos<string>()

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

const keptReason = ({ reason }: Pick<Reply, 'reason'>): string | null => (reason === 'stopped' || reason === 'unsure' || reason === 'refused' || reason === 'newer' || reason === 'text' || reason === 'waits' ? reason : null)

const toKeep = (reply: Reply): string => JSON.stringify({ requestId: reply.requestId, text: reply.text, quote: reply.quote ?? null, at: reply.at, with: reply.with, reason: keptReason(reply) })

function savedReply(saved: string | null | undefined): Reply | null {
  if (!saved) return null
  try {
    const reply = JSON.parse(saved)
    return typeof reply?.requestId === 'string' && typeof reply.text === 'string' ? { ...reply, state: 'failed', reason: keptReason(reply), saved: true } : null
  } catch {
    return null
  }
}

const setOlder = (requestId: string, reply: Reply | null): void => update(s => {
  if (!reply && !s.olderReplies?.[requestId]) return {}
  const { [requestId]: _before, ...olderReplies } = s.olderReplies ?? {}
  return { olderReplies: reply ? { ...olderReplies, [requestId]: reply } : olderReplies }
})

const slotOf = (id: string): Reply | null => (getState().pendingReplies?.[id] as Reply | undefined) ?? savedReply(getState().composerDrafts?.[unsentKey(id)])

export function unsentReply(id: string, requestId: string): Reply | null {
  const slot = slotOf(id)
  if (slot?.requestId === requestId) return slot.state === 'failed' ? slot : null
  const saved = savedReply(getState().composerDrafts?.[olderKey(id, requestId)])
  return saved && ((getState().olderReplies?.[requestId] as Reply | undefined) ?? saved)
}

function keepOlder(id: string, reply: Reply): void {
  saveDraft(olderKey(id, reply.requestId), toKeep(reply))
  if (!reply.saved) setOlder(reply.requestId, reply)
}

function dropOlder(id: string, requestId: string): void {
  if (getState().composerDrafts?.[olderKey(id, requestId)] !== undefined) saveDraft(olderKey(id, requestId), '')
  setOlder(requestId, null)
}

function dropSlot(id: string, requestId: string): void {
  if (savedReply(getState().composerDrafts?.[unsentKey(id)])?.requestId === requestId) saveDraft(unsentKey(id), '')
}

export function forgetReply(id: string, requestId: string): void {
  forgetWaiting(requestId)
  discarded.cancel(key => key === requestId)
  dropSlot(id, requestId)
  dropOlder(id, requestId)
}

const stopsKey = (id: string): DraftKey => `session:${id}:stop:unsent`
const MOST_STOPS = 5
type Stop = string | { tried: string[]; issueId: string | null }
const readStops = (saved: string | undefined): Stop[] => {
  try {
    const list: unknown = JSON.parse(saved ?? '[]')
    return Array.isArray(list) ? list.filter(stop => typeof stop === 'string' || (Array.isArray(stop?.tried) && stop.tried.every((id: unknown) => typeof id === 'string'))) : []
  } catch {
    return []
  }
}
const stopsOf = (id: string): Stop[] => readStops(getState().composerDrafts?.[stopsKey(id)])
function keepStops(id: string, stops: readonly Stop[]): void {
  if (stops.length || stopsOf(id).length) saveDraft(stopsKey(id), stops.length ? JSON.stringify(stops.slice(-MOST_STOPS)) : '')
}

export function addStop(id: string, request: Stop): void {
  const stops = stopsOf(id)
  if (typeof request === 'string') unmarkSent(request)
  else if (stops.some(stop => typeof stop !== 'string')) return
  keepStops(id, [...stops.filter(stop => stop !== request), request])
}

export function dropStop(id: string, requestId: string): void {
  const stops = stopsOf(id)
  const left = stops.filter(stop => typeof stop === 'string' ? stop !== requestId : !stop.tried.includes(requestId))
  if (left.length !== stops.length) keepStops(id, left)
}

const STOPS = /^session:([^:]+):stop:unsent$/
export const keptStops = ({ composerDrafts }: Partial<Pick<AppState, 'composerDrafts'>>): [string, Stop[]][] => Object.entries(composerDrafts ?? {}).flatMap(([key, saved]) => {
  const id = STOPS.exec(key)?.[1]
  return id ? [[id, readStops(saved)]] : []
})

const sameQuote = (a: Quote | null | undefined, b: Quote | null | undefined): boolean => !!a && a.text === b?.text && a.label === b.label

function dropQuote(id: string, quote: Quote | null | undefined): void {
  if (sameQuote(quote, extrasOf(replyDraftKey(id)).quote)) keepExtras(replyDraftKey(id), { quote: null })
}

const TEXT_ONLY: ReadonlySet<string> = new Set(['build_takes_no_files', 'build_takes_no_sources', 'build_takes_no_quotes', 'chat_takes_no_files'])

const OTHER_CHOICE = [
  'agent_unknown', 'agent_not_open', 'agent_not_chosen', 'agent_not_for_conversation', 'needs_claude', 'factory_needs_claude',
  'source_unknown', 'not_your_source', 'hub_not_for_agent', 'machine_unknown', 'machine_revoked', 'machine_paused', 'computer_too_old',
  'tool_unknown', 'template_gone', 'template_missing', 'chat_takes_no_tool', 'work_order_run',
]

const SAYS_WHY: ReadonlySet<string> = new Set([...TEXT_ONLY, ...OTHER_CHOICE, 'page_outdated', 'document_unsaved', 'file_not_found', 'factory_off', 'issue_private', 'document_over_limit', 'document_open_timeout', 'session_busy', 'line_full', 'start_arrived', 'taken_back', 'already_given'])

function emptyBox(id: string, text: string): void {
  if (draftOf(id).trim() !== text) return
  saveDraft(replyDraftKey(id), '')
  keepExtras(replyDraftKey(id), { quoted: undefined, insteadOf: undefined })
}

const waiting = (reply: Reply): Reply => ({ ...reply, state: 'failed', reason: 'waits', note: null, with: { ...reply.with, waited: true } })

export function keepReply(id: string, { requestId, text, quote = null, with: carried }: Asked, instead?: string): void {
  dropQuote(id, quote)
  keepOlder(id, waiting({ requestId, text, quote, at: new Date().toISOString(), state: 'failed', with: carried }))
  if (instead) dropReply(id, instead)
  emptyBox(id, text)
}

export function settleReply(id: string, requestId: string, reason: 'waits' | 'stopped' | null): void {
  const slot = getState().pendingReplies?.[id] as Reply | undefined
  const reply = slot?.requestId === requestId ? slot : unsentReply(id, requestId)
  if (!reply) return
  const next: Reply = reason === 'waits' ? waiting(reply) : { ...reply, reason, note: null }
  saveDraft(olderKey(id, requestId), toKeep(next))
  if (reply === slot) setReply(id, () => next)
  else if (!reply.saved) setOlder(requestId, next)
}

function isOverOwnTurn(id: string, requestId: string): boolean {
  const { agentSessions = [] } = getState()
  const session = agentSessions.find(one => one.id === id)
  if (!session || (!subagentsOf(agentSessions, id).length && !startedBuilds(session))) return false
  const run = latestRun(session)
  if (!isLive(run)) waitForTurnAfter(requestId, run?.id)
  return true
}

const whyFailed = (error: Failure): string => (TEXT_ONLY.has(error?.code ?? '') ? 'text' : offline() || error?.network ? 'offline' : 'problem')

const waitingIn = (run: unknown): WaitingAnswer | undefined => (run as { waiting?: WaitingAnswer } | null | undefined)?.waiting

const know = (id: string, { requestId, text, quote, at, with: carried }: Reply): void =>
  knowText(requestId, { session: id, at, text: withQuote(quote, text), files: (carried?.files ?? []).flatMap(({ name }) => name ?? []), ...(carried?.insteadOf && { insteadOf: carried.insteadOf }) })

const isEditedElsewhere = (error: Failure): boolean => error?.code === 'edited_elsewhere'

function backAsNew(id: string, reply: Reply): void {
  backToBox(id, { ...reply, with: { ...reply.with, insteadOf: undefined } })
  dropReply(id, reply.requestId)
}

const lanes = new Map<string, { last: string; done: Promise<unknown> }>()

export const isInLane = (id: string): boolean => lanes.has(id)

function sendInLine(id: string, { requestId, text, quote = null, with: carried }: Asked, instead?: string): Promise<boolean> {
  const call = calls.get(requestId)
  const before = unsentReply(id, requestId) ?? (instead ? unsentReply(id, instead) : null)
  const reply: Reply = { requestId, text, quote, at: before?.at ?? new Date().toISOString(), state: 'failed', reason: 'sending', note: null, ...(carried && { with: carried }) }
  const otherEdit = before && extrasOf(replyDraftKey(id)).insteadOf?.length
  if (!otherEdit) dropQuote(id, quote)
  markSent(requestId)
  dropStop(id, requestId)
  know(id, reply)
  keepOlder(id, reply)
  if (slotOf(id)?.requestId === requestId) {
    setReply(id, () => null)
    dropSlot(id, requestId)
  }
  if (instead) dropReply(id, instead)
  if (!otherEdit) emptyBox(id, text)
  const flight = flights.get(id)
  const saving = flight && !flight.trip.left && !flight.trip.cancelled ? flight.trip : null
  const done = Promise.allSettled([lanes.get(id)?.done, flight?.outcome]).then(() => saving?.cancelled ? saving.stopped : call?.(newTrip())).then(run => {
    calls.delete(requestId)
    const waiting = waitingIn(run)
    if (waiting) nowWaits(requestId, waiting)
    else {
      setReply(id, () => ({ ...reply, state: 'sent', reason: null }))
      forgetText(requestId)
    }
    forgetReply(id, requestId)
    return true
  }, (error: Failure) => {
    forgetText(requestId)
    if (!unsentReply(id, requestId)) return false
    if (isEditedElsewhere(error)) {
      backAsNew(id, reply)
      return false
    }
    const isLate = error?.code === 'start_arrived'
    if (isLate) calls.delete(requestId)
    keepOlder(id, { ...reply, reason: saving?.cancelled ? 'stopped' : whyFailed(error), note: SAYS_WHY.has(error?.code ?? '') ? error!.message : null, code: error?.code, ...(isLate && { with: { ...carried, insteadOf: undefined } }) })
    return false
  }).finally(() => { if (lanes.get(id)?.last === requestId) lanes.delete(id) })
  lanes.set(id, { last: requestId, done })
  holdWhileSending(requestId, done)
  return done
}

function attempt(id: string, { requestId, text, quote = null, with: carried }: Asked, instead?: string): Promise<boolean> {
  const call = calls.get(requestId)
  const before = unsentReply(id, requestId) ?? (instead ? unsentReply(id, instead) : null)
  const at = before?.at ?? new Date().toISOString()
  const slot = slotOf(id)
  if (slot?.state === 'failed' && slot.requestId !== requestId) keepOlder(id, slot)
  const reply: Reply = { requestId, text, quote, at, state: 'sending', ...(carried && { with: carried }) }
  const trip = newTrip()
  markSent(requestId)
  dropStop(id, requestId)
  forgetStop(id, requestId)
  const otherEdit = before && extrasOf(replyDraftKey(id)).insteadOf?.length
  if (!otherEdit) dropQuote(id, quote)
  setReply(id, () => reply)
  saveDraft(unsentKey(id), toKeep(reply))
  dropOlder(id, requestId)
  if (instead) {
    calls.delete(instead)
    dropOlder(id, instead)
  }
  if (!otherEdit) emptyBox(id, text)
  if (getState().linesUp) know(id, reply)
  const mine = (change: (p: Reply) => Reply) => setReply(id, p => (p?.requestId === requestId ? change(p) : p))
  const outcome = new Promise(resolve => resolve(call?.(trip))).then(
    (run): Outcome => {
      calls.delete(requestId)
      const waiting = waitingIn(run)
      if (waiting) {
        nowWaits(requestId, waiting)
        setReply(id, p => (p?.requestId === requestId ? null : p))
      } else forgetText(requestId)
      mine(p => ({ ...p, state: p.state === 'stopping' ? 'stopping' : 'sent' }))
      forgetReply(id, requestId)
      return { sent: true, run }
    },
    (error: Failure): Outcome => {
      forgetText(requestId)
      const stopped = trip.cancelled || getState().pendingReplies?.[id]?.state === 'stopping'
      const unsure = stopped && trip.left && (!error?.status || error.status >= 500)
      if (unsure) addStop(id, requestId)
      if (!stopped && error?.code === 'session_busy' && isOverOwnTurn(id, requestId)) {
        settleReply(id, requestId, 'waits')
        dropSlot(id, requestId)
        return { sent: false }
      }
      if (!stopped && isEditedElsewhere(error)) {
        backAsNew(id, reply)
        return { sent: false }
      }
      const refused = stopped ? null : error?.code === 'not_waiting' ? 'refused' : error?.code === 'run_superseded' && carried?.answers ? 'newer' : null
      if (refused) calls.delete(requestId)
      const reason = unsure ? 'unsure' : stopped ? 'stopped' : refused ? refused : whyFailed(error)
      const note = !stopped && error && (SAYS_WHY.has(error.code ?? '') || (carried?.tool && error.code === 'not_held')) ? error.message : null
      mine(p => ({ ...p, state: 'failed', reason, note, code: stopped ? undefined : error?.code }))
      if (getState().pendingReplies?.[id]?.requestId === requestId) {
        saveDraft(olderKey(id, requestId), toKeep({ ...reply, reason }))
        dropSlot(id, requestId)
      }
      return { sent: false }
    },
  )
  flights.set(id, { requestId, trip, outcome })
  holdWhileSending(requestId, outcome)
  return outcome.then(({ sent }) => sent)
}

type Asked = Pick<Reply, 'requestId' | 'text' | 'quote' | 'with'>

export function sendReply(id: string, asked: Asked, call: ReplyCall, instead?: string, isInLine = false): Promise<boolean> {
  calls.set(asked.requestId, call)
  return (isInLine ? sendInLine : attempt)(id, asked, instead)
}

export function retryReply(id: string, requestId: string): Promise<boolean> | null {
  const reply = unsentReply(id, requestId)
  if (reply?.state !== 'failed' || reply.reason === 'sending' || !calls.has(reply.requestId)) return null
  return attempt(id, reply)
}

export function flightOf(session: Arrivals & { id: string }) {
  const reply = getState().pendingReplies?.[session.id]
  const flight = flights.get(session.id)
  if (!flight || flight.requestId !== reply?.requestId || !replyInFlight(session, reply)) return null
  return { requestId: flight.requestId, run: flight.outcome.then(({ run }) => (run as { id?: string } | undefined)?.id) }
}

export function haltReply(id: string): Promise<Outcome> | null {
  const flight = flights.get(id)
  if (!flight) return null
  if (flight.trip.left) setReply(id, p => (p ? { ...p, state: 'stopping' } : p))
  else flight.trip.cancel()
  return flight.outcome
}

export const unhaltReply = (id: string): void => setReply(id, p => (p?.state === 'stopping' ? { ...p, state: 'sent' } : p))

function dropReply(id: string, requestId: string): void {
  calls.delete(requestId)
  if (getState().pendingReplies?.[id]?.requestId === requestId) setReply(id, () => null)
  forgetReply(id, requestId)
}

export function discardReply(id: string, requestId: string): (() => void) | undefined {
  const reply = unsentReply(id, requestId)
  if (!reply) return
  const call = calls.get(requestId)
  dropQuote(id, reply.quote)
  dropReply(id, requestId)
  return discarded.keep(requestId, () => {
    const session = getState().agentSessions?.find(item => item.id === id)
    if ((session && arrived(session, reply)) || slotOf(id)?.requestId === requestId || unsentReply(id, requestId)) return
    if (call) calls.set(requestId, call)
    keepOlder(id, reply)
  })
}

export const sentAgainWith = ({ requestId, reason, with: carried }: Reply) => ({ ...(isFinal({ reason }) ? { ...(carried?.original && { original: carried.original }), documentId: carried?.documentId, sources: carried?.sources, ...picked(carried?.sources, carried?.addedByHand), files: carried?.files, past: carried?.answers, ...(carried?.later && { later: carried.later }), ...(carried?.insteadOf && { insteadOf: carried.insteadOf }), instead: requestId } : { requestId, ...carried }), quoted: carried?.quoted ?? [] })

export function backToBox(id: string, reply: Pick<Reply, 'text' | 'quote' | 'with'>): boolean {
  const box = replyDraftKey(id)
  const { quote: held, quoted: heldFrom = [], insteadOf = [], original: standingChoice, ...standingSources } = extrasOf(box)
  const { original, isOtherAi, document } = joinChoices(standingChoice, reply.with?.original, reply.with?.documentId ?? reply.with?.original?.documentId)
  const joins = !!reply.quote && !!held && !sameQuote(reply.quote, held)
  const words = joins ? withQuote(reply.quote, reply.text) : reply.text
  const quoted = placesOf(joins ? reply.quote : null, ...placesSentWith({ text: reply.text, quoted: reply.with?.quoted }), ...heldFrom)
  const standing = draftOf(id)
  saveDraft(box, standing.trim() ? `${words}\n\n${standing}` : words)
  keepExtras(box, { ...(reply.quote && !held && { quote: reply.quote }), quoted: quoted.length > 0 ? quoted : undefined, ...(original && { original }), ...(reply.with?.insteadOf && { insteadOf: [...new Set([...insteadOf, ...reply.with.insteadOf])] }) })
  const opened = document ? [document] : []
  if (reply.with?.sources?.length || opened.length) keepExtras(box, joinedSources(reply.with ?? {}, standingSources, { sources: opened, addedByHand: opened }))
  if (reply.with?.files?.length) putBackFiles(box, reply.with.files.map(({ fileId, name }) => ({ fileId, name: name ?? 'File', size: 0, text: 'ok', lineCount: null, truncated: false })))
  return isOtherAi
}

export function editReply(id: string, requestId: string): boolean {
  const reply = unsentReply(id, requestId)
  if (!reply) return false
  const isOtherAi = backToBox(id, reply)
  dropReply(id, requestId)
  return isOtherAi
}

export function moveToReply(id: string, from: DraftKey, moveFiles: (to: DraftKey, also: { unfinished: true }) => void): boolean {
  const box = replyDraftKey(id)
  const savedIn = (key: DraftKey) => getState().composerDrafts?.[key] ?? ''
  if (savedIn(box).trim() || savedIn(extrasKey(box)) || savedIn(filesKey(box))) return false
  const extras = extrasOf(from)
  saveDraft(box, savedIn(from))
  keepExtras(box, extras)
  moveFiles(box, { unfinished: true })
  saveDraft(extrasKey(from), '')
  saveDraft(from, '')
  return true
}

export const arrived = (session: Arrivals, reply: Pick<Reply, 'requestId'>): boolean => session.activities.some(a => a.requestId === reply.requestId) || session.runs.some(r => r.requestId === reply.requestId) || !!session.line?.some(item => item.requestId === reply.requestId)

export const replyWaiting = (session: Arrivals | null | undefined, reply: Reply | null | undefined): boolean => !!reply && !!session && !arrived(session, reply)

export const replyInFlight = (session: Arrivals | null | undefined, reply: Reply | null | undefined): boolean => replyWaiting(session, reply) && reply!.state !== 'failed'

const sentElsewhere = (reply: Reply | null, busy: ReadonlySet<string>): Reply | null => (reply && busy.has(reply.requestId) ? { ...reply, state: 'elsewhere' } : reply)

const KEPT = /^session:([^:]+):(?:kept-[^:]+:)?unsent$/
export const keptReplies = ({ composerDrafts }: Partial<Pick<AppState, 'composerDrafts'>>): [string, Reply][] => Object.entries(composerDrafts ?? {}).flatMap(([key, saved]) => {
  const id = KEPT.exec(key)?.[1]
  const reply = id ? savedReply(saved) : null
  return id && reply ? [[id, reply]] : []
})

const savedFor = (drafts: Record<string, string> | undefined, id: string): string => Object.entries(drafts ?? {}).flatMap(([key, saved]) => (KEPT.exec(key)?.[1] === id ? [saved] : [])).join('\n')

const inOrder = (replies: readonly Reply[]): Reply[] => replies.toSorted((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0))

export const usePendingReplies = (session: (Arrivals & { id: string }) | null | undefined): Reply[] => {
  const pending = useStore(s => (session ? (s.pendingReplies?.[session.id] as Reply | undefined) ?? null : null))
  const saved = useStore(s => (session ? savedFor(s.composerDrafts, session.id) : ''))
  const failed = useStore(s => s.olderReplies)
  const busy = useStore(elsewhereNow)
  const all = useMemo(() => {
    const byRequest = new Map(saved.split('\n').flatMap(text => {
      const reply = savedReply(text)
      return reply ? [[reply.requestId, (failed?.[reply.requestId] as Reply | undefined) ?? sentElsewhere(reply, busy)!] as const] : []
    }))
    if (pending) byRequest.set(pending.requestId, pending)
    return inOrder([...byRequest.values()])
  }, [pending, saved, failed, busy])
  return useMemo(() => all.filter(reply => replyWaiting(session, reply)), [all, session])
}

export const usePendingReply = (session: (Arrivals & { id: string }) | null | undefined): Reply | null => {
  const latest = useStore(s => (session ? s.pendingReplies?.[session.id]?.requestId ?? null : null))
  const replies = usePendingReplies(session)
  return (latest ? replies.find(reply => reply.requestId === latest) : replies.find(reply => reply.state === 'elsewhere') ?? replies.findLast(({ reason }) => reason !== 'sending')) ?? null
}

export const useReplySending = (session: (Arrivals & { id: string }) | null | undefined): boolean => replyInFlight(session, usePendingReply(session))

export const keyOf = (item: { requestId?: string | undefined; id: string }): string => item.requestId ?? item.id

type Placed = { run?: { id: string } | null | undefined; activities: readonly { type: string; inside?: true }[] }

function placeOf(segments: readonly Placed[], reply: Reply): number {
  const meant = reply.state === 'failed' ? meantFor(reply) : undefined
  const after = meant ? segments.findLastIndex(({ run }) => run?.id === meant) : -1
  const next = after < 0 ? -1 : segments.findIndex(({ run, activities }, i) => i > after && !!run && activities.some(opensTurn))
  return next < 0 ? segments.length : next
}

export function withReply<S extends Placed>(segments: readonly S[], reply: Reply | null | undefined): (S | ReplySegment)[] {
  if (!reply) return [...segments]
  const names = (reply.with?.files ?? []).flatMap(file => file.name ?? [])
  const prompt: ReplyPrompt = { id: reply.requestId, requestId: reply.requestId, at: reply.at, type: 'prompt', body: withQuote(reply.quote, reply.text), ...(names.length > 0 && { files: names }), reply: reply.state, reason: reply.reason ?? null, note: reply.note ?? null }
  return (segments as readonly (S | ReplySegment)[]).toSpliced(placeOf(segments, reply), 0, { key: reply.requestId, run: null, activities: [prompt] })
}

let scripted: ScriptedRuns = null
export const scriptRuns = (runs: ScriptedRuns): void => { scripted = runs }
export const scriptedRuns = (): ScriptedRuns => scripted
