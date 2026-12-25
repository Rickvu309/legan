import type { AgentRun, AgentSession, RunState, SessionActivity, WorkAttempt } from '../../../../../shared/index.ts'

type Owner = Pick<WorkAttempt, 'order' | 'n' | 'run'>

export function runsOf({ order, n, run: latest }: Owner, runs: readonly AgentRun[] = []): AgentRun[] {
  return runs
    .filter(({ id, work }) => id === latest || (work?.action === 'build' && work.order === order && work.attempt === n))
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
}

const CUT_SHORT: ReadonlySet<RunState> = new Set(['failed', 'stopped', 'lost'])

export function sessionOf(attempt: Owner, session: AgentSession | undefined, records: readonly AgentRun[]): AgentSession | null {
  if (!session) return null
  const ids = new Set([attempt.run, ...records.map(one => one.id)])
  const runs = session.runs.filter(one => ids.has(one.id))
  const last = runs.at(-1)
  if (!last) return null
  const cut = new Set(runs.filter(one => CUT_SHORT.has(one.state)).map(one => one.id))
  const askedInVain = ({ runId = '', type, signal }: SessionActivity) => (type === 'elicitation' || (type === 'response' && !signal)) && cut.has(runId)
  return {
    ...session,
    id: `${session.id}:${attempt.n}`,
    plan: session.runs.at(-1)?.id === last.id ? session.plan : null,
    runs,
    activities: session.activities.filter(one => !!one.runId && ids.has(one.runId)).map(one => askedInVain(one) ? { ...one, type: 'thought' } : one),
  }
}

export const hasSteps = (session: AgentSession | null): session is AgentSession => !!session?.activities.some(one => one.type === 'thought' || one.type === 'action' || one.type === 'elicitation' || (one.type === 'response' && !one.signal))

export function questionOf(session: AgentSession | undefined, runs: readonly AgentRun[]): string | null {
  const last = runs.at(-1)
  if (last?.state !== 'waiting_input') return null
  return last.question ?? session?.activities.findLast(one => one.type === 'elicitation' && one.runId === last.id)?.body ?? null
}
