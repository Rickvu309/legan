import type { OutboundColumns } from './channel.ts'

export const telegramRef = (botId: number, chatId: number, messageId: number): string => `telegram:${botId}:${chatId}:${messageId}`

export const emailRef = (messageId: string): string => `email:${messageId}`

export function refOf({ botId, chatId, telegramMessageId, emailMessageId }: OutboundColumns): string {
  if (emailMessageId !== undefined) return emailRef(emailMessageId)
  if (botId === undefined || chatId === undefined || telegramMessageId === undefined) throw new Error('A sent message has no message id.')
  return telegramRef(botId, chatId, telegramMessageId)
}
