import type { AgentRun, AgentSession, Computer, ComputersPages, RunState, WorkKind } from '../../../../shared/index.ts'
import { stopsWhenBack } from '../../lib/stopping/stopping.ts'
import { placeOf, whyOf } from '../../lib/why/why.ts'
import { spentText } from './jobTokens.ts'
import { jobPath, jobTitle } from './jobs.ts'

export type Past = { run: string; title: string; state: string; at: string; says: string; to: string | null; stops: boolean }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'choice' | 'work' | 'queuedReason' | 'createdAt' | 'tokens' | 'agentSessionId' | 'endedAt' | 'stopRequested' | 'reason'>

type Facts = { runs: readonly Run[]; sessions: readonly Pick<AgentSession, 'id' | 'title'>[]; computers: readonly (Parameters<typeof placeOf>[1]['list'][number] & { status?: Computer['status'] })[] | undefined; factory: boolean; since?: string | null; names?: ReadonlyMap<string, string>; now?: Date }

const STATES: Record<RunState, string> = {
  queued: 'Waiting', running: 'Running', stopping: 'Stopping', waiting_input: 'Needs your input', done: 'Done', failed: 'Failed', stopped: 'Stopped', lost: 'Lost contact',
}

const COMPUTERS_PAGES: ComputersPages = { task: 'Router', factory: 'Settings, Computers' }
const OF_THE_TASK_APP: ReadonlySet<WorkKind> = new Set(['chat', 'document', 'message', 'thread'])

export const waitingWords = (reason: string, { choice, work }: Pick<Run, 'choice' | 'work'>): string =>
  !work && choice && OF_THE_TASK_APP.has(choice.kind) ? reason : reason.replaceAll(COMPUTERS_PAGES.factory, COMPUTERS_PAGES.task)

const WITHDRAWN = 'withdrawn'

const isThread = ({ choice }: Run): boolean => choice?.kind === 'thread'

function titleOf(run: Run, session: string | undefined): string {
  const { choice, work } = run
  if (choice?.kind !== 'checks') return jobTitle(run, session)
  if (work?.key) return `Checks of ${work.key}`
  return work && 'repository' in work && typeof work.repository === 'string' ? `Tried the checks of ${work.repository}` : 'Tried the checks'
}

export function happened({ runs, sessions, computers, factory, since = null, names, now }: Facts): Past[] {
  const titles = new Map(sessions.map(({ id, title }) => [id, title]))
  const places = { synced: computers !== undefined, list: computers ?? [] }
  const newest = runs.filter(run => run.reason !== WITHDRAWN).toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
  const thread = newest.find(isThread)
  return newest.filter(run => run === thread || !isThread(run)).map(run => {
    const { id, session, state, work, queuedReason, createdAt } = run
    const place = placeOf(run.machine, places)
    const { what, why } = whyOf(run, place, names, now)
    const status = places.list.find(one => one.id === run.machine)?.status
    const whenBack = place && place !== 'removed' && stopsWhenBack(run, { ...place, ...(status && { status }) })
    const open = jobPath(run, titles.has(session), factory)
    return {
      run: id, title: titleOf(run, titles.get(session)), state: STATES[state] ?? 'Unknown state', at: createdAt, to: open,
      stops: !work && !!open && (state === 'running' || state === 'queued'),
      says: state === 'queued' ? waitingWords(queuedReason ?? 'It starts soon.', run) : [whenBack, what, why, spentText(run, since)].filter(Boolean).join(' '),
    }
  })
}
