import type { FactoryComment, FactoryCommentMessage, FactoryLink } from '../../../../../shared/index.ts'
import { getState, insert, patch, remove, uid } from '../../../lib/store.ts'
import { dayText } from './kinds.ts'
import { now as clockNow, nowISO } from './clock.ts'

const message = (text: string): FactoryCommentMessage => ({ id: uid('msg'), by: getState().session.me, text: text.trim(), at: nowISO() })

const current = (id: string) => getState().factoryComments?.find(one => one.id === id)

export function startThread({ on, project, quote = null, text }: { on: FactoryLink; project: string; quote?: FactoryComment['quote']; text: string }): string {
  const id = uid('cmt')
  insert('factoryComments', { id, project, on, quote, messages: [message(text)], resolvedAt: null, resolvedBy: null, createdAt: nowISO() })
  return id
}

export function reply(id: string, text: string): void {
  const thread = current(id)
  if (thread) patch('factoryComments', id, { messages: [...thread.messages, message(text)] })
}

export function editMessage(id: string, messageId: string, text: string): void {
  const thread = current(id)
  if (thread) patch('factoryComments', id, { messages: thread.messages.map(one => one.id === messageId ? { ...one, text: text.trim(), editedAt: nowISO() } : one) })
}

export function deleteMessage(id: string, messageId: string): () => void {
  const before = current(id)
  if (!before) return () => {}
  const left = before.messages.filter(one => one.id !== messageId)
  if (!left.length) {
    remove('factoryComments', id)
    return () => insert('factoryComments', { ...before, id: uid('cmt') })
  }
  patch('factoryComments', id, { messages: left })
  return () => {
    const thread = current(id)
    const gone = before.messages.find(one => one.id === messageId)
    if (thread && gone) patch('factoryComments', id, { messages: [...thread.messages, gone].toSorted((a, b) => a.at.localeCompare(b.at)) })
  }
}

export const resolveThread = (id: string, resolved: boolean): void =>
  patch('factoryComments', id, { resolvedAt: resolved ? nowISO() : null, resolvedBy: resolved ? getState().session.me : null })

export const threadsOn = (comments: readonly FactoryComment[] | undefined, on: FactoryLink): FactoryComment[] =>
  (comments ?? []).filter(one => one.on.kind === on.kind && one.on.id === on.id).toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))

export function shortTime(iso: string, at: Date = clockNow()): string {
  const minutes = Math.floor((at.getTime() - Date.parse(iso)) / 60_000)
  if (!(minutes >= 0) || minutes >= 24 * 60) return dayText(iso, at)
  return minutes < 1 ? 'now' : minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`
}
