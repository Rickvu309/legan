import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Need } from '../../../../../shared/index.ts'
import { api, remote } from '../../../lib/remote/index.ts'
import { getState, subscribe, update, useStore, type AppState } from '../../../lib/store.ts'
import { createAsking } from './asking.ts'
import { markChecked, putBack, stillOpen } from './needs.ts'

export type Needs = {
  status: 'loading' | 'error' | 'ready'
  needs: readonly Need[]
  retry: () => void
  check: (rows: readonly Need[]) => () => void
}

type Loaded = Pick<Needs, 'status' | 'needs'>

const NOTHING: readonly Need[] = []
const SAVED_WITHIN_MS = 3000

export const standIn: { read: () => Promise<readonly Need[]> } = { read: async () => NOTHING }

async function readNeeds(): Promise<readonly Need[]> {
  const client = remote()
  if (!client) return standIn.read()
  let late: ReturnType<typeof setTimeout> | undefined
  await Promise.race([client.idle(), new Promise(resolve => { late = setTimeout(resolve, SAVED_WITHIN_MS) })]).finally(() => clearTimeout(late))
  return (await api().request<{ needs: Need[] }>('GET', '/needs')).needs
}

const FACTORY = ['requirements', 'blueprints', 'workOrders', 'workAttempts', 'workDeliveries', 'factorySuggestions', 'specProposals', 'guidanceNotes', 'testCases', 'testRuns', 'testResults', 'feedback', 'feedbackThemes'] as const satisfies readonly (keyof AppState)[]

const chatFacts = (sessions: AppState['agentSessions']): string =>
  JSON.stringify(sessions.map(({ id, title, project, seenAt, doneAt, archivedAt, runs }) => [id, title, project, seenAt, doneAt, archivedAt, runs.at(-1)?.id, runs.at(-1)?.state]))
const issueFacts = (issues: AppState['issues']): string =>
  JSON.stringify(issues.map(({ id, title, project, status, dueDate, draft, declined }) => [id, title, project, status, dueDate, draft, !!declined]))

const differ = (before: AppState, now: AppState): boolean =>
  (before.agentSessions !== now.agentSessions && chatFacts(before.agentSessions) !== chatFacts(now.agentSessions))
  || (before.issues !== now.issues && issueFacts(before.issues) !== issueFacts(now.issues))
  || FACTORY.some(key => before[key] !== now[key])

function onChange(ask: () => void): () => void {
  let before = getState()
  const off = subscribe(() => {
    const now = getState()
    const changed = differ(before, now)
    before = now
    if (changed) ask()
  })
  const onSight = () => { if (document.visibilityState === 'visible') ask() }
  window.addEventListener('focus', onSight)
  document.addEventListener('visibilitychange', onSight)
  return () => {
    off()
    window.removeEventListener('focus', onSight)
    document.removeEventListener('visibilitychange', onSight)
  }
}

let kept: { client: ReturnType<typeof remote>; needs: readonly Need[] } | undefined

const startWith = (): Loaded => {
  const client = remote()
  return client && kept?.client === client ? { status: 'ready', needs: kept.needs } : { status: 'loading', needs: NOTHING }
}

export function useNeeds(): Needs {
  const [{ status, needs }, setLoaded] = useState(startWith)
  const sessions = useStore(s => s.agentSessions)
  const asking = useMemo(() => createAsking({
    read: readNeeds,
    got: needs => {
      kept = { client: remote(), needs }
      setLoaded({ status: 'ready', needs })
    },
    failed: () => setLoaded(now => now.status === 'ready' ? now : { status: 'error', needs: NOTHING }),
  }), [])
  useEffect(() => {
    void asking.askNow()
    const off = onChange(asking.askSoon)
    return () => {
      off()
      asking.leave()
    }
  }, [asking])
  const retry = useCallback(() => {
    setLoaded({ status: 'loading', needs: NOTHING })
    void asking.askNow()
  }, [asking])
  const check = useCallback((rows: readonly Need[]) => {
    const { sessions: marked, before } = markChecked(getState().agentSessions, rows)
    update({ agentSessions: marked })
    return () => {
      update(s => ({ agentSessions: putBack(s.agentSessions, before) }))
      setLoaded(now => {
        const here = new Set(now.needs.map(one => one.id))
        return { ...now, needs: [...now.needs, ...rows.filter(one => !here.has(one.id))].toSorted((a, b) => b.since.localeCompare(a.since)) }
      })
    }
  }, [])
  return { status, needs: useMemo(() => stillOpen(needs, sessions), [needs, sessions]), retry, check }
}
