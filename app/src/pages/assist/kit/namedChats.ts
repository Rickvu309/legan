import { chatName, chatTitle } from './chatName.ts'

export type NamedChat = { id: string; title: string } | 'another'

const NAMED = /(?<![\w@])@(chat-[a-z0-9]{1,8})(?![\w-])/i
const WHOLE = /^chat-(?=.*\d).{8}$/

export const splitChats = (text: string): string[] => text.split(NAMED)

export function chatNamed(chats: readonly { id: string; title: string }[], written: string): NamedChat | null {
  const name = written.toLowerCase()
  const [chat, second] = chats.filter(one => chatName(one.id) === name)
  if (chat && !second) return { id: chat.id, title: chatTitle(chat) }
  return WHOLE.test(name) ? 'another' : null
}
