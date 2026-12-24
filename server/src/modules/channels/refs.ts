import type { OutboundColumns } from './channel.ts'

export const telegramRef = (botId: number, chatId: number, messageId: number): string => `telegram:${botId}:${chatId}:${messageId}`

export function telegramMessageIn(refs: readonly string[], botId: number, chatId: number): number | null {
  const start = telegramRef(botId, chatId, 0).slice(0, -1)
  const ref = refs.find(value => value.startsWith(start))
  return ref ? Number(ref.slice(start.length)) : null
}

export const emailRef = (messageId: string): string => `email:${messageId}`

export function refOf({ botId, chatId, telegramMessageId, emailMessageId }: OutboundColumns): string {
  if (emailMessageId !== undefined) return emailRef(emailMessageId)
  if (botId === undefined || chatId === undefined || telegramMessageId === undefined) throw new Error('A sent message has no message id.')
  return telegramRef(botId, chatId, telegramMessageId)
}
