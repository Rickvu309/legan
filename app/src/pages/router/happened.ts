import type { AgentRun, AgentSession, ComputersPages, RunState, WorkKind } from '../../../../shared/index.ts'
import { placeOf, whyOf } from '../../lib/why/why.ts'
import { spentText } from './jobTokens.ts'
import { jobTitle } from './jobs.ts'

export type Past = { run: string; title: string; state: string; at: string; says: string; to: string | null }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'choice' | 'work' | 'queuedReason' | 'createdAt' | 'tokens' | 'agentSessionId' | 'endedAt'>

type Facts = { runs: readonly Run[]; sessions: readonly Pick<AgentSession, 'id' | 'title'>[]; computers: Parameters<typeof placeOf>[1]['list'] | undefined; factory: boolean; since?: string | null }

const STATES: Record<RunState, string> = {
  queued: 'Waiting', running: 'Running', stopping: 'Stopping', waiting_input: 'Needs your input', done: 'Done', failed: 'Failed', stopped: 'Stopped', lost: 'Lost contact',
}

const COMPUTERS_PAGES: ComputersPages = { task: 'Router', factory: 'Settings, Computers' }
const OF_THE_TASK_APP: ReadonlySet<WorkKind> = new Set(['chat', 'document', 'message', 'thread'])

const waitingWords = (reason: string, { choice, work }: Pick<Run, 'choice' | 'work'>): string =>
  !work && choice && OF_THE_TASK_APP.has(choice.kind) ? reason : reason.replaceAll(COMPUTERS_PAGES.factory, COMPUTERS_PAGES.task)

const isThread = ({ choice }: Run): boolean => choice?.kind === 'thread'

function titleOf(run: Run, session: string | undefined): string {
  const { choice, work } = run
  if (choice?.kind !== 'checks') return jobTitle(run, session)
  if (work?.key) return `Checks of ${work.key}`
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
      run: id, title: titleOf(run, titles.get(session)), state: STATES[state] ?? 'Unknown state', at: createdAt, to: open || null,
      says: state === 'queued' ? waitingWords(queuedReason ?? 'It starts soon.', run) : [what, why, spentText(run, since)].filter(Boolean).join(' '),
    }
  })
}
