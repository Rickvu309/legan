import type { AgentRun, AgentSession, Computer } from '../../../../shared/index.ts'
import { AGENTS, said } from '../../lib/agent/computer.ts'
import { stopsWhenBack } from '../../lib/stopping/stopping.ts'

export type Job = { run: string; title: string; says: string; stops: boolean }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'work' | 'choice' | 'stopRequested'>

function saysOf(run: Run, computer: Pick<Computer, 'name' | 'status'>): string {
  const { state, agent, work } = run
  if (computer.status !== 'online') return stopsWhenBack(run, computer) ?? `Waiting for ${computer.name} to come back.`
  if (state === 'stopping') return 'Stopping…'
  if (work?.action === 'checks') return 'Running the checks, with no agent.'
  return work?.action === 'deliver' ? 'Opening the pull request.' : said(`Running with ${AGENTS[agent].label}.`)
}

export const jobTitle = ({ choice, work }: Pick<AgentRun, 'choice' | 'work'>, session: string | undefined, otherwise = 'Untitled job'): string =>
  choice?.kind === 'thread' ? 'Conversation with Legan' : session?.trim() || work?.key || otherwise

const triedIn = (work: Run['work']): string | undefined => work?.action === 'checks' ? `Checks of ${work.repository ?? 'a repository'}` : undefined

const isNow = ({ state }: Pick<AgentRun, 'state'>): boolean => state === 'running' || state === 'stopping'

export const runningNow = (computers: readonly Pick<Computer, 'id' | 'status'>[], runs: readonly Pick<AgentRun, 'machine' | 'state'>[]): number =>
  runs.filter(run => isNow(run) && computers.some(computer => computer.id === run.machine && computer.status === 'online')).length

export function jobsOn(computer: Pick<Computer, 'id' | 'name' | 'status'>, runs: readonly Run[], sessions: readonly Pick<AgentSession, 'id' | 'title'>[]): Job[] {
  return runs.filter(run => run.machine === computer.id && isNow(run)).map(run => ({
    run: run.id,
    title: jobTitle(run, sessions.find(session => session.id === run.session)?.title, triedIn(run.work)),
    says: saysOf(run, computer),
    stops: run.state === 'running' && run.work?.action !== 'deliver',
  }))
}
