import type { AppState } from '../../../lib/store.ts'

const LETTERS = 8

export const chatName = (session: string): string => `chat-${session.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-LETTERS)}`

export const chatTitle = (chat: Pick<AppState['agentSessions'][number], 'title'>): string => chat.title.trim() || 'Untitled'
