export type Holder = { outside: boolean; web: boolean }

export type Reach = 'any' | 'named'

export const reachIn = (settings: Readonly<Record<string, unknown>> | null | undefined): Reach => (settings?.['otherChats'] === undefined ? 'any' : 'named')

export const ONLY_NAMED = 'The person lets you find and read only the chats that they name with @ in this chat, and your own sub-agents; they can change this in Settings, under AI & agents, “Your other chats”.'

export const isShut = ({ outside, web }: Holder): boolean => outside && web

export const whyNoTools = (holder: Holder): { reason: 'outside_and_web'; text: string } | null => (isShut(holder)
  ? { reason: 'outside_and_web', text: 'Agents in this chat can’t start sub-agents or read your other chats, because it holds text from someone else and can use the web.' }
  : null)

export const givesText = (holder: Holder, chat: { outside: boolean }): boolean => !isShut(holder) && (holder.outside || !chat.outside)

export const titleFor = (holder: Holder, { title, titleOutside }: { title: string | null; titleOutside: boolean }): 'own' | 'marked' | 'none' =>
  title === null || isShut(holder) ? 'none' : titleOutside ? 'marked' : 'own'

export const whyNoText = (holder: Holder): string => isShut(holder)
  ? 'You get only this line: your work holds text from someone else and can use the web, and Legan never adds text of other chats to that.'
  : 'You get only this line: it holds text from someone else or work without the web, and Legan gives that only to work that holds text from someone else and cannot use the web. If you need it, tell the person to ask about it in that chat.'
