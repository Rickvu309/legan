import type { FactoryComment, FactoryCommentMessage, FactoryLink } from '../../../../../shared/index.ts'
import { getState, insert, patch, remove, uid } from '../../../lib/store.ts'

const now = () => new Date().toISOString()

const message = (text: string): FactoryCommentMessage => ({ id: uid('msg'), by: getState().session.me, text: text.trim(), at: now() })

const current = (id: string) => getState().factoryComments?.find(one => one.id === id)

export function startThread({ on, project, quote = null, text }: { on: FactoryLink; project: string; quote?: FactoryComment['quote']; text: string }): string {
  const id = uid('cmt')
  insert('factoryComments', { id, project, on, quote, messages: [message(text)], resolvedAt: null, resolvedBy: null, createdAt: now() })
  return id
}

export function reply(id: string, text: string): void {
  const thread = current(id)
  if (thread) patch('factoryComments', id, { messages: [...thread.messages, message(text)] })
}

export function editMessage(id: string, messageId: string, text: string): void {
  const thread = current(id)
  if (thread) patch('factoryComments', id, { messages: thread.messages.map(one => one.id === messageId ? { ...one, text: text.trim(), editedAt: now() } : one) })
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
  patch('factoryComments', id, { resolvedAt: resolved ? now() : null, resolvedBy: resolved ? getState().session.me : null })

export const threadsOn = (comments: readonly FactoryComment[] | undefined, on: FactoryLink): FactoryComment[] =>
  (comments ?? []).filter(one => one.on.kind === on.kind && one.on.id === on.id).toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
