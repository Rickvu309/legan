import { useMemo } from 'react'
import { feedTime } from '../../lib/feed.ts'
import { getState, type AppState } from '../../lib/store.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import type { FindMentions, Mention } from './Mentions.tsx'
import { folded, wholeKey } from './records.ts'

type Chat = AppState['agentSessions'][number]

export const MOST = 8
const LETTERS = 8
const CHATS_BESIDE_RECORDS = 2

export const chatName = (session: string): string => `chat-${session.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-LETTERS)}`

export const chatTitle = (chat: Pick<Chat, 'title'>): string => chat.title.trim() || 'Untitled'

const lastAt = ({ activities, createdAt }: Chat): string => activities.at(-1)?.at ?? createdAt

export function findChats(chats: readonly Chat[], me: string, current: string | null | undefined, words: string): Mention[] {
  const wanted = folded(words).split(/\s+/).filter(Boolean)
  const mine = chats.filter(chat => chat.id !== current && chat.runs.length > 0 && (!chat.creator || chat.creator === me))
  if (mine.some(chat => chatName(chat.id) === wanted[0])) return []
  const found = mine
    .filter(chat => { const text = folded(`${chatName(chat.id)} ${chatTitle(chat)}`); return wanted.every(word => text.includes(word)) })
    .toSorted((a, b) => lastAt(b).localeCompare(lastAt(a)))
  const alike = Map.groupBy(found, chatTitle)
  return found.map(chat => {
    const title = chatTitle(chat)
    return { key: `@${chatName(chat.id)}`, title, icon: 'asChat', ...(alike.get(title)!.length > 1 && { when: feedTime({ at: lastAt(chat) }) }) }
  })
}

export const beside = (records: FindMentions, chats: FindMentions | null): FindMentions => words => {
  const found = records(words)
  const [first = '', next] = words.trim().split(/\s+/)
  const isNamed = next !== undefined && records(first).some(record => wholeKey(first)(record.key))
  const more = chats && !isNamed ? chats(words) : []
  return [...found.slice(0, MOST - Math.min(CHATS_BESIDE_RECORDS, more.length)), ...more]
}

export function useChatMentions(current: string | null | undefined): FindMentions | null {
  const on = useSubagentsHere()
  return useMemo(() => on ? words => { const { agentSessions, session } = getState(); return findChats(agentSessions, session.me, current, words) } : null, [on, current])
}
