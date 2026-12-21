import { useMemo } from 'react'
import { getState, update, useStore } from '../../lib/store.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { withQuote } from './quote.js'
import { offline } from './online.js'

export const replyDraftKey = id => `session:${id}`
const unsentKey = id => `session:${id}:unsent`

export const REPLY_REASON = { offline: 'You’re offline.', problem: 'Legan had a problem.' }

const calls = new Map()

const replyBoxes = new Map()

export function holdReplyBox(id, box) {
  replyBoxes.set(id, box)
  return () => { if (replyBoxes.get(id) === box) replyBoxes.delete(id) }
}

export const focusReply = id => replyBoxes.get(id)?.current?.querySelector('textarea')?.focus()

const setReply = (id, fn) => update(s => {
  const next = { ...s.pendingReplies }
  const value = fn(next[id])
  if (value) next[id] = value
  else delete next[id]
  return { pendingReplies: next }
})

const draftOf = id => getState().composerDrafts?.[replyDraftKey(id)] ?? ''

const keepUnsent = (id, reply) => saveDraft(unsentKey(id), reply ? JSON.stringify({ requestId: reply.requestId, text: reply.text, quote: reply.quote ?? null, at: reply.at }) : '')

function savedReply(saved) {
  if (!saved) return null
  try {
    const reply = JSON.parse(saved)
    return typeof reply?.requestId === 'string' && typeof reply.text === 'string' ? { ...reply, state: 'failed', reason: null, saved: true } : null
  } catch {
    return null
  }
}

function attempt(id, requestId, text, quote) {
  const call = calls.get(requestId)
  const reply = { requestId, text, quote, at: getState().pendingReplies?.[id]?.at ?? new Date().toISOString(), state: 'sending' }
  setReply(id, () => reply)
  keepUnsent(id, reply)
  if (draftOf(id).trim() === text) saveDraft(replyDraftKey(id), '')
  return Promise.resolve().then(call).then(
    () => {
      calls.delete(requestId)
      setReply(id, p => p?.requestId === requestId ? { ...p, state: 'sent' } : p)
      keepUnsent(id, null)
      return true
    },
    error => {
      const reason = offline() || error?.network ? 'offline' : 'problem'
      const note = error?.code === 'document_unsaved' ? error.message : null
      setReply(id, p => p?.requestId === requestId ? { ...p, state: 'failed', reason, note } : p)
      return false
    },
  )
}

export function sendReply(id, { requestId, text, quote = null }, call) {
  calls.set(requestId, call)
  return attempt(id, requestId, text, quote)
}

export function retryReply(id) {
  const reply = getState().pendingReplies?.[id]
  if (reply?.state !== 'failed' || !calls.has(reply.requestId)) return null
  return attempt(id, reply.requestId, reply.text, reply.quote ?? null)
}

export const unsentReply = id => savedReply(getState().composerDrafts?.[unsentKey(id)])

export function discardReply(id) {
  const reply = getState().pendingReplies?.[id]
  if (reply) calls.delete(reply.requestId)
  setReply(id, () => null)
  keepUnsent(id, null)
}

const arrived = (session, reply) => session.activities.some(a => a.requestId === reply.requestId) || session.runs.some(r => r.requestId === reply.requestId)

export const replyWaiting = (session, reply) => !!reply && !!session && !arrived(session, reply)

export const replyInFlight = (session, reply) => replyWaiting(session, reply) && reply.state !== 'failed'

export const usePendingReply = session => {
  const pending = useStore(s => (session ? s.pendingReplies?.[session.id] ?? null : null))
  const saved = useStore(s => (session ? s.composerDrafts?.[unsentKey(session.id)] ?? null : null))
  const reply = useMemo(() => pending ?? savedReply(saved), [pending, saved])
  return replyWaiting(session, reply) ? reply : null
}

export const useReplySending = session => replyInFlight(session, usePendingReply(session))

export const keyOf = item => item.requestId ?? item.id

export function withReply(segments, reply) {
  if (!reply) return segments
  const prompt = { id: reply.requestId, requestId: reply.requestId, at: reply.at, type: 'prompt', body: withQuote(reply.quote, reply.text), reply: reply.state, reason: reply.reason ?? null, note: reply.note ?? null }
  return [...segments, { key: reply.requestId, run: null, activities: [prompt] }]
}

let scripted = null
export const scriptRuns = runs => { scripted = runs }
export const scriptedRuns = () => scripted
