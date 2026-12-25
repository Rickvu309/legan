import type { AgentRun, AgentSession, Computer, RunState } from '../../../../shared/index.ts'
import { placeOf, whyOf } from '../../lib/why/why.ts'
import { spentText } from './jobTokens.ts'

export type Past = { run: string; title: string; state: string; at: string; says: string; to: string | null }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'choice' | 'work' | 'queuedReason' | 'createdAt' | 'tokens' | 'agentSessionId' | 'endedAt'>

type Facts = { runs: readonly Run[]; sessions: readonly Pick<AgentSession, 'id' | 'title'>[]; computers: readonly Pick<Computer, 'id' | 'name'>[] | undefined; factory: boolean; since?: string | null }

const STATES: Record<RunState, string> = {
  queued: 'Waiting', running: 'Running', stopping: 'Stopping', waiting_input: 'Needs your input', done: 'Done', failed: 'Failed', stopped: 'Stopped', lost: 'Lost contact',
}

const isThread = ({ choice }: Run): boolean => choice?.kind === 'thread'

function titleOf({ choice, work }: Run, session: string | undefined): string {
  if (choice?.kind === 'thread') return 'Conversation with Legan'
  if (choice?.kind !== 'checks') return session?.trim() || work?.key || 'Untitled job'
  return work && 'repository' in work && typeof work.repository === 'string' ? `Tried the checks of ${work.repository}` : 'Tried the checks'
}

export function happened({ runs, sessions, computers, factory, since = null }: Facts): Past[] {
  const titles = new Map(sessions.map(({ id, title }) => [id, title]))
  const places = { synced: computers !== undefined, list: computers ?? [] }
  const newest = runs.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
  const thread = newest.find(isThread)
  return newest.filter(run => run === thread || !isThread(run)).map(run => {
    const { id, session, state, work, choice, queuedReason, createdAt } = run
    const { what, why } = whyOf(run, placeOf(run.machine, places))
    const open = work?.key ? factory && `/work-order/${work.key}` : titles.has(session) && choice?.kind !== 'thread' && `/workbench/${session}`
    return {
      run: id, title: titleOf(run, titles.get(session)), state: STATES[state], at: createdAt, to: open || null,
      says: state === 'queued' ? queuedReason ?? 'It starts soon.' : [what, why, spentText(run, since)].filter(Boolean).join(' '),
    }
  })
}
