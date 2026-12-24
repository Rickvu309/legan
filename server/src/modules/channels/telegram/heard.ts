import type { Heard } from '../channel.ts'
import { telegramRef } from '../refs.ts'
import type { TelegramPayload } from './receive.ts'

export function telegramHeard({ botId, chatId, messageId, message }: Partial<TelegramPayload>): Heard | null {
  if (!message || message.kind === 'other' || message.kind === 'start') return null
  const at = (id: number | null | undefined) => (botId && chatId && id ? [telegramRef(botId, chatId, id)] : [])
  return {
    kind: 'message',
    text: message.text || (message.kind === 'new' ? '/new' : null),
    content: { files: message.kind === 'document' ? [{ name: message.file.name ?? 'photo.jpg' }] : [], ...(message.kind === 'unsupported' ? { unread: message.what } : {}) },
    refs: at(messageId),
    repliesTo: message.kind === 'reply' || message.kind === 'document' ? at(message.repliedMessageId) : [],
  }
}
