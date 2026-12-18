import { getState, update, useStore } from '../../lib/store.js'
import { saveDraft } from '../../lib/drafts.js'
import { withQuote } from './quote.js'

export const replyDraftKey = id => `session:${id}`

const calls = new Map()

const setReply = (id, fn) => update(s => {
  const next = { ...s.pendingReplies }
  const value = fn(next[id])
  if (value) next[id] = value
  else delete next[id]
  return { pendingReplies: next }
})

const draftOf = id => getState().composerDrafts?.[replyDraftKey(id)] ?? ''

function attempt(id, requestId, text, quote) {
  const call = calls.get(requestId)
  setReply(id, () => ({ requestId, text, quote, at: new Date().toISOString(), state: 'sending' }))
  return Promise.resolve().then(call).then(
    () => {
      calls.delete(requestId)
      setReply(id, p => p?.requestId === requestId ? { ...p, state: 'sent' } : p)
      if (draftOf(id).trim() === text) saveDraft(replyDraftKey(id), '')
      return true
    },
    () => {
      setReply(id, p => p?.requestId === requestId ? { ...p, state: 'failed' } : p)
      if (draftOf(id).trim() === text) saveDraft(replyDraftKey(id), '')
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

const arrived = (session, reply) => session.activities.some(a => a.requestId === reply.requestId) || session.runs.some(r => r.requestId === reply.requestId)

export const replyWaiting = (session, reply) => !!reply && !!session && !arrived(session, reply)

export const replyInFlight = (session, reply) => replyWaiting(session, reply) && reply.state !== 'failed'

export const usePendingReply = session => {
  const reply = useStore(s => (session ? s.pendingReplies?.[session.id] ?? null : null))
  return replyWaiting(session, reply) ? reply : null
}

export const useReplySending = session => replyInFlight(session, usePendingReply(session))

export const keyOf = item => item.requestId ?? item.id

export function withReply(segments, reply) {
  if (!reply) return segments
  const prompt = { id: reply.requestId, requestId: reply.requestId, at: reply.at, type: 'prompt', body: withQuote(reply.quote, reply.text), reply: reply.state }
  return [...segments, { key: reply.requestId, run: null, activities: [prompt] }]
}

let scripted = null
export const scriptRuns = runs => { scripted = runs }
export const scriptedRuns = () => scripted
