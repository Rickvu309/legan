import type { AgentRun, AgentSession, Computer } from '../../../../shared/index.ts'
import { AGENTS } from '../../lib/agent/computer.ts'

export type Job = { run: string; title: string; says: string; stops: boolean }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'work'>

function saysOf({ state, agent, work }: Run, computer: Pick<Computer, 'name' | 'status'>): string {
  if (computer.status !== 'online') return `Waiting for ${computer.name} to come back.`
  if (state === 'stopping') return 'Stopping…'
  if (work?.action === 'checks') return 'Running the checks, with no agent.'
  return work?.action === 'deliver' ? 'Opening the pull request.' : `Running with ${AGENTS[agent].label}.`
}

const triedIn = (work: Run['work']): string | null => work?.action === 'checks' ? `Checks of ${work.repository ?? 'a repository'}` : null

const isNow = ({ state }: Pick<AgentRun, 'state'>): boolean => state === 'running' || state === 'stopping'

export const runningNow = (computers: readonly Pick<Computer, 'id' | 'status'>[], runs: readonly Pick<AgentRun, 'machine' | 'state'>[]): number =>
  runs.filter(run => isNow(run) && computers.some(computer => computer.id === run.machine && computer.status === 'online')).length

export function jobsOn(computer: Pick<Computer, 'id' | 'name' | 'status'>, runs: readonly Run[], sessions: readonly Pick<AgentSession, 'id' | 'title'>[]): Job[] {
  return runs.filter(run => run.machine === computer.id && isNow(run)).map(run => ({
    run: run.id,
    title: sessions.find(session => session.id === run.session)?.title || run.work?.key || triedIn(run.work) || 'Untitled job',
    says: saysOf(run, computer),
    stops: run.state === 'running' && run.work?.action !== 'deliver',
  }))
}
