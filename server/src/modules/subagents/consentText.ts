import type { SubagentsWishKind } from '../../../../shared/index.ts'
import { MOST_OPEN } from './limits.ts'

const COMES: Record<SubagentsWishKind, string> = { read: 'their answer', ask: 'the answer of that chat, or with a no', work: 'what that chat did, or with a no' }

export const ASK_FIRST = 'The person agrees first before you read another chat or write to it, unless they name it with @ in this chat. So this shows only titles and times, and only titles were searched. Use read_chat or message_chat with the short name, and Legan asks the person.'
export const NAMED_IN_REQUEST = 'The person agrees first before another chat is read, unless they name it with @ in the request you work on. So this shows only titles and times, and only titles were searched. You can’t ask them from here: if you need one of these chats, say so in your answer.'
export const NAME_IT = 'The person agrees first before you use another chat, and you can’t ask them from here. If you need that chat, say so in your answer, and ask the person to name it with @ in a message.'

export const openedText = (name: string, kind: SubagentsWishKind): string =>
  `The person has to agree first, and sees your request about ${name} in this chat now. Nothing was ${kind === 'read' ? 'read' : 'sent'} yet. Don’t try again and don’t wait. Go on with what you can do without it, or end your turn: Legan starts your next turn with ${COMES[kind]}.`
export const saidNoText = (name: string): string => `The person said no to your request about ${name}. Go on without that chat. The no counts until the person writes a new message here.`
export const anotherText = (name: string): string => `The person hasn’t answered your earlier request about ${name} yet, so this one was not added. Go on with what you can do without it, or end your turn: Legan starts your next turn after the answer.`
export const fullText = `${MOST_OPEN} of your requests wait for the person already, and that is the most. Go on with what you can do without this one, or end your turn.`
export const withdrawnText = (name: string): string => `Your request about ${name} is taken back. The person no longer sees it.`

const WHY_GONE: Readonly<Record<string, string>> = {
  chat_gone: 'that chat is no longer there',
  only_named: 'the person now lets you use only the chats that they name with @ in this chat',
  file_closed: 'one of its files was deleted or is private now',
  closed: 'something in it was deleted or is private now',
}

export function wishSays({ state, reason }: { state: string; reason: string | null }): string {
  if (state === 'sent') return 'is open to you now, because the person agreed. Read it with read_chat.'
  if (state === 'no') return 'stays closed to you, because the person said no to your request. Go on without it. The no counts until the person writes a new message here.'
  return `didn’t get your request, because ${WHY_GONE[reason ?? ''] ?? 'it can’t take it now'}. Go on without it.`
}
