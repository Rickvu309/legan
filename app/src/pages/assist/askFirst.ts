import type { AgentSession, SubagentsChat, SubagentsWish, SubagentsWishKind } from '../../../../shared/index.ts'
import { AGENT_NAME, STATE_LABEL, isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { waitsFor, waitsLabel } from './subagents.ts'
import type { Reason } from './threadVoice.ts'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities' | 'wishes'> & { mine?: unknown }

const NONE: readonly SubagentsWish[] = []

export const asksFirst = (chat: Chat): boolean => !!chat.wishes?.length && isOwnChat(chat)

export const askedAloud = (chat: Chat): Reason[] => (asksFirst(chat) ? chat.wishes!.map(id => ({ key: id, text: 'Legan needs your answer. An agent wants to use another chat.' })) : [])

export function waitsHere(chat: Chat, subagents: readonly AgentSession[]): { label: string; asks: boolean } | null {
  if (asksFirst(chat) && !isLive(latestRun(chat))) return { label: STATE_LABEL.awaitingInput, asks: true }
  const waits = waitsFor(chat, subagents)
  return waits && { label: waitsLabel(waits), asks: waits.asks }
}

export function openWishes(chat: Chat, read: SubagentsChat | null): readonly SubagentsWish[] {
  if (!asksFirst(chat) || !read || !('wishes' in read)) return NONE
  return read.wishes?.filter(({ id }) => chat.wishes!.includes(id)) ?? NONE
}

const WANTS: Record<SubagentsWishKind, string> = { read: 'wants to read', ask: 'wants to ask', work: 'wants to give work to' }

export const wantsLine = ({ agent, kind }: Pick<SubagentsWish, 'agent' | 'kind'>): string => `${AGENT_NAME[agent]} ${WANTS[kind]}`

const ALSO: Record<SubagentsWishKind, string> = {
  read: 'Allow lets it read that chat until this request is done.',
  ask: 'Send also lets it read that chat and write to it again until this request is done.',
  work: 'Send also lets it read that chat, write to it and give it more work until this request is done.',
}

export const alsoLine = ({ kind, text }: Pick<SubagentsWish, 'kind' | 'text'>): string =>
  text === null ? 'This can’t be shown any more, because something behind it was deleted or is private now. So it can’t be sent.' : ALSO[kind]

export const buttonsOf = ({ kind }: Pick<SubagentsWish, 'kind'>): { yes: string; no: string; done: string } =>
  kind === 'read' ? { yes: 'Allow', no: 'Don’t allow', done: 'Allowed' } : { yes: 'Send', no: 'Don’t send', done: 'Sent' }

const SHOWN_LETTERS = 700
const SHOWN_LINES = 10

export function startOf(text: string): string | null {
  const lines = text.split('\n')
  if (lines.length <= SHOWN_LINES && text.length <= SHOWN_LETTERS) return null
  return `${lines.slice(0, SHOWN_LINES).join('\n').slice(0, SHOWN_LETTERS).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}

export const foldedText = ({ text, outside }: Pick<SubagentsWish, 'text' | 'outside'>): string | null => (outside || !text ? null : startOf(text))
