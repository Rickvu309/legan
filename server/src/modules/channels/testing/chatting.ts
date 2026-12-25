import type { AccountId } from '../../../platform/index.ts'
import { linkBot, type Setup, type TelegramCall, type TelegramUser } from './support.ts'

export const an: TelegramUser = { id: 7000000001, username: 'an_vn' }

export type Entry = { channel: string; heldBack: string | null; id: string; kind: string; author: string; origin: string; itemId: string | null; text: string | null; content: Record<string, unknown> }

export async function settleAll(s: Setup): Promise<void> {
  while (await s.handle.processNext()) {}
  await s.platform.outbox.drain()
}

export async function onTelegram(s: Setup, accountId: AccountId): Promise<void> {
  await linkBot(s, accountId, an)
  await s.platform.outbox.drain()
}

export async function history(s: Setup, headers: Record<string, string>): Promise<Entry[]> {
  const res = await s.app.request('/api/bot/history', { headers })
  return ((await res.json()) as { entries: Entry[] }).entries.toReversed()
}

export const texts = (s: Setup): string[] => s.telegramCalls.filter(call => call.method === 'sendMessage').map(call => String(call.body['text']))

export type MessageButton = { text: string; url?: string; callback_data?: string }

export const buttonsOn = (call: TelegramCall | undefined): MessageButton[] => (call?.body['reply_markup'] as { inline_keyboard: MessageButton[][] } | undefined)?.inline_keyboard.flat() ?? []
