import type { BotNews, BotPage, BotState, Need } from '../../../../shared/index.ts'
import { api, followRun } from '../../lib/remote/index.ts'
import type { Source } from './conversation.ts'
import { written } from './words.ts'

const get = <T>(path: string) => api().request<T>('GET', path)

export const server: Source = {
  page: before => get<BotPage>(`/bot/history${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  state: () => get<BotState>('/bot/state'),
  needs: async () => (await get<{ needs: Need[] }>('/needs')).needs,
  follow: (account, { read, news }) => api().stream(`/bot/stream?account=${encodeURIComponent(account)}`, { read, news: data => news(data as BotNews) }),
  write(run, hear) {
    const following = followRun({ api: api(), runId: run, onEvents: events => hear(written(events)) })
    following.update({ events: 1 })
    return () => following.stop()
  },
  send: message => api().request<{ stored: boolean }>('POST', '/channels/app/messages', { json: message }),
  stop: turn => api().request<void>('POST', `/bot/turns/${encodeURIComponent(turn)}/stop`),
  remove: async entry => (await api().request<{ deleted: string[] } | null | undefined>('DELETE', `/bot/entries/${encodeURIComponent(entry)}`))?.deleted ?? [],
  removeAll: () => api().request<void>('DELETE', '/bot/entries'),
  remembered: async () => (await get<{ count: number }>('/bot/facts')).count,
}
