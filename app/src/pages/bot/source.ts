import type { BotDay, BotClosedFact, BotFact, BotFacts, BotFound, BotNews, BotNotices, BotPage, BotState, Need } from '../../../../shared/index.ts'
import { api, followRun } from '../../lib/remote/index.ts'
import type { Source } from './conversation.ts'
import { written } from './words.ts'

const get = <T>(path: string) => api().request<T>('GET', path)

export const server: Source = {
  page: before => get<BotPage>(`/bot/history${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  around: entry => get<BotPage>(`/bot/history?around=${encodeURIComponent(entry)}`),
  newer: after => get<BotPage>(`/bot/history?after=${encodeURIComponent(after)}`),
  search: (words, before) => api().request<BotFound>('POST', '/bot/search', { json: { words, before } }),
  day: (day, zone) => get<BotDay>(`/bot/days/${encodeURIComponent(day)}?zone=${encodeURIComponent(zone)}`),
  removeDay: ({ day, zone, seen }) => api().request('DELETE', `/bot/days/${encodeURIComponent(day)}?${new URLSearchParams({ zone, seen })}`),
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
  notices: () => get<BotNotices>('/bot/notices'),
  changeNotices: wanted => api().request<BotNotices>('PATCH', '/bot/notices', { json: wanted }),
  less: entry => api().request('POST', `/bot/notices/${encodeURIComponent(entry)}/less`),
  again: entry => api().request<{ said: string }>('POST', `/bot/notices/${encodeURIComponent(entry)}/again`),
  undo: entry => api().request<{ said: string }>('POST', `/bot/entries/${encodeURIComponent(entry)}/undo`),
  facts: () => get<BotFacts>('/bot/facts'),
  correctFact: (id, wanted) => api().request<{ fact: BotFact; closed: BotClosedFact }>('POST', `/bot/facts/${encodeURIComponent(id)}/correct`, { json: wanted }),
  pauseFacts: on => api().request<Pick<BotFacts, 'pausedSince'>>('PUT', '/bot/facts/pause', { json: { on } }),
  forgetFact: id => api().request('DELETE', `/bot/facts/${encodeURIComponent(id)}`),
}
