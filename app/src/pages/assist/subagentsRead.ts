import { useEffect, useSyncExternalStore } from 'react'
import type { AgentSession, SubagentsChat, SubagentsEarlierTalks, SubagentsTalkText, SubagentsWishAnswer } from '../../../../shared/index.ts'
import { toast } from '../../design-system/index.ts'
import { ApiError, api } from '../../lib/remote/index.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { getState, update, useStore } from '../../lib/store.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { moveSign } from './seesSubagents.ts'
import { asksFirst } from './askFirst.ts'
import { buildsSign, startedBuilds } from './builds.ts'
import { wroteToChats } from './messagesUsed.ts'
import { nextLost, subagentsOf } from './subagents.ts'
import { talkSigns } from './talks.ts'
import { startedByChat } from './writer.ts'

const READ_AGAIN_MS = 10_000

const reads = new Map<string, SubagentsChat>()
const listeners = new Set<() => void>()
const tell = () => { for (const listener of listeners) listener() }
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const keep = (id: string, answer: SubagentsChat) => {
  reads.set(id, answer)
  tell()
}
const path = (id: string) => `/subagents/chats/${encodeURIComponent(id)}`

export const subagentCalls = {
  read: (id: string): Promise<SubagentsChat> => api().request<SubagentsChat>('GET', path(id)),
  stop: (id: string): Promise<{ stopped: number }> => api().request<{ stopped: number }>('POST', `${path(id)}/stop`),
  stopAll: (id: string): Promise<{ stopped: number }> => api().request<{ stopped: number }>('POST', `${path(id)}/stop-all`),
  dismissMove: (id: string, suggestion: string) => api().request('POST', `${path(id)}/move-suggestions/${encodeURIComponent(suggestion)}/dismiss`),
  answer: (id: string, wish: string, which: 'yes' | 'no', shows?: string): Promise<SubagentsWishAnswer> => api().request<SubagentsWishAnswer>('POST', `${path(id)}/wishes/${encodeURIComponent(wish)}/${which}`, shows ? { json: { shows } } : {}),
  earlier: (id: string, before: string | null): Promise<SubagentsEarlierTalks> => api().request<SubagentsEarlierTalks>('GET', `${path(id)}/talks${before === null ? '' : `?before=${encodeURIComponent(before)}`}`),
  talk: (talk: string, before: string | null): Promise<SubagentsTalkText> => api().request<SubagentsTalkText>('GET', `/subagents/talks/${encodeURIComponent(talk)}${before === null ? '' : `?before=${encodeURIComponent(before)}`}`),
  stopTalk: (id: string, talk: string): Promise<{ stopped: number }> => api().request<{ stopped: number }>('POST', `${path(id)}/talks/${encodeURIComponent(talk)}/stop`),
}

export const readAgain = async (id: string): Promise<void> => keep(id, await subagentCalls.read(id))

export const useSubagentsRead = (id: string): SubagentsChat | null => useSyncExternalStore(listen, () => reads.get(id) ?? null)

const keepBuilds = (id: string, answer: SubagentsChat | null) =>
  update(s => ({ chatBuilds: { ...s.chatBuilds, [id]: (answer && 'main' in answer && answer.main.builds) || [] } }))

const stateKey = (session: Pick<AgentSession, 'id' | 'runs'>): string => {
  const run = latestRun(session)
  return `${session.id}:${run?.id}:${run?.state}`
}

export function useReadSubagents(session: Pick<AgentSession, 'id' | 'runs' | 'activities' | 'wishes' | 'moveSuggestion' | 'talks'> & { project?: string | null; mine?: unknown } | null): void {
  const isHere = useSubagentsHere()
  const id = session?.id ?? ''
  const subagents = useStore(s => subagentsOf(s.agentSessions, id))
  const isSubagent = !!session && startedByChat(session) !== null
  const wishes = useStore(() => !!session && asksFirst(session)) ? session!.wishes!.join(' ') : ''
  const move = useStore(() => session && moveSign(session))
  const talks = useStore(() => (session ? talkSigns(session) : ''))
  const wrote = useStore(() => !!session && wroteToChats(session))
  const builds = useStore(s => (session && startedBuilds(session) ? `builds:${buildsSign(session.project, s)}` : ''))
  const key = !isHere || !session ? '' : isSubagent ? (talks || latestRun(session)?.state === 'stopped' ? [talks, stateKey(session)].join(' ') : '') : subagents.length || wishes || talks || move || wrote || builds ? [wishes, talks, move, builds, ...[session, ...subagents].map(stateKey)].join(' ') : ''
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
        keep(id, answer)
        if (!builds) return
        keepBuilds(id, answer)
        readWhenLost()
      }, (error: { status?: number }) => {
        if (!isCurrent) return
        if (builds && error?.status === 404) keepBuilds(id, null)
        else if (!(wishes || talks || move || builds)) return
        if (move && error?.status === 404) {
          if (reads.delete(id)) tell()
          if (!wishes && !talks) return
        }
        clearTimeout(timer)
        timer = setTimeout(read, READ_AGAIN_MS)
      })
    }
    read()
    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [id, key, wishes, talks, move, builds])
}

const notStopped = (): false => {
  toast('Legan couldn’t stop it. Try again.', { tone: 'error', replaceKey: 'stop-failed' })
  return false
}

export async function stopSubagents(id: string, which: 'stop' | 'stopAll'): Promise<boolean> {
  try {
    await subagentCalls[which](id)
    return true
  } catch {
    return notStopped()
  }
}

export async function stopTalk(id: string, talk: string): Promise<boolean> {
  let stopped = 0
  try {
    ({ stopped } = await subagentCalls.stopTalk(id, talk))
  } catch {
    return notStopped()
  }
  await subagentCalls.read(id).then(answer => keep(id, answer), () => {})
  return stopped > 0
}
