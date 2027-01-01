import assert from 'node:assert/strict'
import type { AgentSession, SubagentsChat, SubagentsTalk, SubagentsTalkSign, SubagentsTalkText } from '../../../../../shared/index.ts'
import type { Bench } from './bench.ts'

type At = Pick<Bench, 'app'>

export function pageOf(s: Bench) {
  const get = async <T>(path: string, headers = s.person.headers, on: At = s): Promise<T | number> => {
    const res = await on.app.request(`/api/subagents/${path}`, { headers })
    return res.status === 200 ? await res.json() as T : res.status
  }
  const talks = async (chat: string, headers = s.person.headers): Promise<SubagentsTalk[]> => {
    const seen = await get<SubagentsChat>(`chats/${chat}`, headers)
    return (typeof seen !== 'number' && seen.talks) || []
  }
  const talk = async (chat: string): Promise<SubagentsTalk> => {
    const found = await talks(chat)
    assert.equal(found.length, 1)
    return found[0]!
  }
  const text = async (id: string, before: string | null = null): Promise<SubagentsTalkText> => {
    const found = await get<SubagentsTalkText>(`talks/${id}${before ? `?before=${before}` : ''}`)
    assert.ok(typeof found !== 'number', `${found}`)
    return found
  }
  const stop = async (chat: string, id: string, { headers = s.person.headers, on = s }: { headers?: Record<string, string>; on?: At } = {}): Promise<number> => {
    const res = await on.app.request(`/api/subagents/chats/${chat}/talks/${id}/stop`, { method: 'POST', headers })
    return res.status === 200 ? (await res.json() as { stopped: number }).stopped : res.status
  }
  const signs = async (chat: string): Promise<SubagentsTalkSign[]> => ((await s.records.get(s.me, 'agentSessions', chat))?.data as AgentSession | undefined)?.talks ?? []
  return { get, talks, talk, text, stop, signs }
}
