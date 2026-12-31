import { useEffect, useSyncExternalStore } from 'react'
import type { AgentSession, SubagentsChat, SubagentsWishAnswer } from '../../../../shared/index.ts'
import { toast } from '../../design-system/index.ts'
import { api } from '../../lib/remote/index.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { getState, useStore } from '../../lib/store.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { asksFirst } from './askFirst.ts'
import { wroteToChats } from './messagesUsed.ts'
import { nextLost, subagentsOf } from './subagents.ts'
import { startedByChat } from './writer.ts'

const READ_AGAIN_MS = 10_000

const reads = new Map<string, SubagentsChat>()
const listeners = new Set<() => void>()
const tell = () => { for (const listener of listeners) listener() }
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const path = (id: string) => `/subagents/chats/${encodeURIComponent(id)}`

export const subagentCalls = {
  read: (id: string): Promise<SubagentsChat> => api().request<SubagentsChat>('GET', path(id)),
  stop: (id: string): Promise<{ stopped: number }> => api().request<{ stopped: number }>('POST', `${path(id)}/stop`),
  stopAll: (id: string): Promise<{ stopped: number }> => api().request<{ stopped: number }>('POST', `${path(id)}/stop-all`),
  answer: (id: string, wish: string, which: 'yes' | 'no'): Promise<SubagentsWishAnswer> => api().request<SubagentsWishAnswer>('POST', `${path(id)}/wishes/${encodeURIComponent(wish)}/${which}`),
}

export const useSubagentsRead = (id: string): SubagentsChat | null => useSyncExternalStore(listen, () => reads.get(id) ?? null)

const stateKey = (session: Pick<AgentSession, 'id' | 'runs'>): string => {
  const run = latestRun(session)
  return `${session.id}:${run?.id}:${run?.state}`
}

export function useReadSubagents(session: Pick<AgentSession, 'id' | 'runs' | 'activities' | 'wishes'> & { mine?: unknown }): void {
  const isHere = useSubagentsHere()
  const { id } = session
  const subagents = useStore(s => subagentsOf(s.agentSessions, id))
  const isSubagent = startedByChat(session) !== null
  const wishes = useStore(() => asksFirst(session)) ? session.wishes!.join(' ') : ''
  const wrote = useStore(() => wroteToChats(session))
  const key = !isHere ? '' : isSubagent ? (latestRun(session)?.state === 'stopped' ? stateKey(session) : '') : subagents.length || wishes || wrote ? [wishes, ...[session, ...subagents].map(stateKey)].join(' ') : ''
  useEffect(() => {
    if (!key) return
    let isCurrent = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      const lost = nextLost(subagentsOf(getState().agentSessions, id), Date.now())
      clearTimeout(timer)
      if (lost !== null) timer = setTimeout(read, lost + 1000)
      subagentCalls.read(id).then(answer => {
        if (!isCurrent) return
        reads.set(id, answer)
        tell()
      }, () => {
        if (!isCurrent || !wishes) return
        clearTimeout(timer)
        timer = setTimeout(read, READ_AGAIN_MS)
      })
    }
    read()
    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [id, key, wishes])
}

export async function stopSubagents(id: string, which: 'stop' | 'stopAll'): Promise<boolean> {
  try {
    await subagentCalls[which](id)
    return true
  } catch {
    toast('Legan couldn’t stop it. Try again.', { tone: 'error', replaceKey: 'stop-failed' })
    return false
  }
}
