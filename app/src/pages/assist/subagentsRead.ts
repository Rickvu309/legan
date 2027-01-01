import { useEffect, useSyncExternalStore } from 'react'
import type { AgentSession, SubagentsChat, SubagentsWishAnswer } from '../../../../shared/index.ts'
import { toast } from '../../design-system/index.ts'
import { ApiError, api } from '../../lib/remote/index.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { getState, update, useStore } from '../../lib/store.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { asksFirst } from './askFirst.ts'
import { buildsSign, startedBuilds } from './builds.ts'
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

const keepBuilds = (id: string, answer: SubagentsChat | null) =>
  update(s => ({ chatBuilds: { ...s.chatBuilds, [id]: (answer && 'main' in answer && answer.main.builds) || [] } }))

const stateKey = (session: Pick<AgentSession, 'id' | 'runs'>): string => {
  const run = latestRun(session)
  return `${session.id}:${run?.id}:${run?.state}`
}

export function useReadSubagents(session: Pick<AgentSession, 'id' | 'runs' | 'activities' | 'wishes'> & { project?: string | null; mine?: unknown } | null): void {
  const isHere = useSubagentsHere()
  const id = session?.id ?? ''
  const subagents = useStore(s => subagentsOf(s.agentSessions, id))
  const isSubagent = !!session && startedByChat(session) !== null
  const wishes = useStore(() => !!session && asksFirst(session)) ? session!.wishes!.join(' ') : ''
  const wrote = useStore(() => !!session && wroteToChats(session))
  const builds = useStore(s => (session && startedBuilds(session) ? `builds:${buildsSign(session.project, s)}` : ''))
  const key = !isHere || !session ? '' : isSubagent ? (latestRun(session)?.state === 'stopped' ? stateKey(session) : '') : subagents.length || wishes || wrote || builds ? [wishes, builds, ...[session, ...subagents].map(stateKey)].join(' ') : ''
  useEffect(() => {
    if (!key) return
    let isCurrent = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const readWhenLost = () => {
      const { agentSessions, chatBuilds } = getState()
      const lost = nextLost(subagentsOf(agentSessions, id), Date.now(), builds ? chatBuilds?.[id] : [])
      clearTimeout(timer)
      if (lost !== null) timer = setTimeout(read, lost + 1000)
    }
    const read = () => {
      readWhenLost()
      subagentCalls.read(id).then(answer => {
        if (!isCurrent) return
        reads.set(id, answer)
        tell()
        if (!builds) return
        keepBuilds(id, answer)
        readWhenLost()
      }, (error: unknown) => {
        if (!isCurrent) return
        if (builds && error instanceof ApiError && error.status === 404) keepBuilds(id, null)
        else if (!wishes && !builds) return
        clearTimeout(timer)
        timer = setTimeout(read, READ_AGAIN_MS)
      })
    }
    read()
    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [id, key, wishes, builds])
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
