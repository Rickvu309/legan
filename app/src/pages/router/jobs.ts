import type { AgentRun, AgentSession, Computer } from '../../../../shared/index.ts'
import { AGENTS } from '../../lib/agent/computer.ts'

export type Job = { run: string; title: string; says: string; stops: boolean }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'work'>

function saysOf({ state, agent, work }: Run, computer: Pick<Computer, 'name' | 'status'>): string {
  if (computer.status !== 'online') return `Waiting for ${computer.name} to come back.`
  if (state === 'stopping') return 'Stopping…'
  return work?.action === 'deliver' ? 'Opening the pull request.' : `Running with ${AGENTS[agent].label}.`
}

export function jobsOn(computer: Pick<Computer, 'id' | 'name' | 'status'>, runs: readonly Run[], sessions: readonly Pick<AgentSession, 'id' | 'title'>[]): Job[] {
  return runs.filter(run => run.machine === computer.id && (run.state === 'running' || run.state === 'stopping')).map(run => ({
    run: run.id,
    title: sessions.find(session => session.id === run.session)?.title || run.work?.key || 'Untitled job',
    says: saysOf(run, computer),
    stops: run.state === 'running' && run.work?.action !== 'deliver',
  }))
}
