import { useEffect, useState } from 'react'
import type { HubHolds } from '../../../../shared/index.ts'
import { useStore, type AppState } from '../../lib/store.ts'
import { failedText, hubCalls } from './hubCalls.ts'

const ASK_AGAIN_MS = 5 * 60_000

const changesIn = ({ agentAccounts, computers, hubs }: Pick<AppState, 'agentAccounts' | 'computers' | 'hubs'>): string => JSON.stringify([
  agentAccounts?.map(({ id, source, state, label, expiresAt }) => [id, source, state, label, expiresAt]),
  hubs?.map(({ machine, accounts }) => [machine, accounts.map(({ id, on }) => [id, on])]),
  computers?.map(({ id, status, pausedAt, proxy, agents }) => [id, status, pausedAt, !!proxy, agents.map(agent => [agent.id, agent.problem])]),
])

export type HoldsRead = { holds: HubHolds | null; known: boolean; failed: string | null; again: () => void }

export function useHubHolds(hub: string): HoldsRead {
  const changes = useStore(changesIn)
  const [asks, setAsks] = useState(0)
  const [answer, setAnswer] = useState<{ hub: string; holds: HubHolds | null; failed: string | null } | null>(null)
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') setAsks(n => n + 1) }
    const every = setInterval(again, ASK_AGAIN_MS)
    document.addEventListener('visibilitychange', again)
    return () => {
      clearInterval(every)
      document.removeEventListener('visibilitychange', again)
    }
  }, [])
  useEffect(() => {
    let here = true
    hubCalls.accounts(hub).then(holds => { if (here) setAnswer({ hub, holds, failed: null }) }, (error: unknown) => {
      if (here) setAnswer(last => last?.hub === hub && !last.failed ? last : { hub, holds: null, failed: failedText(error, 'Legan couldn’t load the accounts that are signed in on this computer. Try again.') })
    })
    return () => { here = false }
  }, [hub, changes, asks])
  const now = answer?.hub === hub ? answer : null
  return { holds: now?.holds ?? null, known: !!now && !now.failed, failed: now?.failed ?? null, again: () => setAsks(n => n + 1) }
}
