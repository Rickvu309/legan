import type { AgentRun, AgentSession, Computer } from '../../../../shared/index.ts'
import { AGENTS, said } from '../../lib/agent/computer.ts'
import { canBeStopped, stopsWhenBack } from '../../lib/stopping/stopping.ts'

export type Job = { run: string; title: string; to?: string; says: string; stops: boolean }

type Run = Pick<AgentRun, 'id' | 'session' | 'state' | 'agent' | 'machine' | 'work' | 'choice' | 'stopRequested' | 'createdAt'>

function saysOf(run: Run, computer: Pick<Computer, 'name' | 'status'>): string {
  const { state, agent, work } = run
  if (computer.status !== 'online') return stopsWhenBack(run, computer) ?? `Waiting for ${computer.name} to come back.`
  if (state === 'stopping') return 'Stopping…'
  if (work?.action === 'feedback') return 'Reading comments and failed checks, with no agent.'
  if (work?.action === 'issues') return `Using GitHub on ${computer.name}.`
  if (work?.action === 'checks') return 'Running the checks, with no agent.'
  return work?.action === 'deliver' ? 'Opening the pull request.' : said(`Running with ${AGENTS[agent].label}.`)
}

export const jobTitle = ({ choice, work }: Pick<AgentRun, 'choice' | 'work'>, session: string | undefined, otherwise = 'Untitled job'): string =>
  work?.action === 'feedback' ? `GitHub feedback for ${work.key}` : work?.action === 'issues' ? 'Reading GitHub issues' : choice?.kind === 'thread' ? 'Conversation with Legan' : session?.trim() || work?.key || otherwise

const triedIn = (work: Run['work']): string | undefined => work?.action === 'checks' ? `Checks of ${work.repository ?? 'a repository'}` : undefined

const isNow = ({ state }: Pick<AgentRun, 'state'>): boolean => state === 'running' || state === 'stopping'

export const runningNow = (computers: readonly Pick<Computer, 'id' | 'status'>[], runs: readonly Pick<AgentRun, 'machine' | 'state'>[]): number =>
  runs.filter(run => isNow(run) && computers.some(computer => computer.id === run.machine && computer.status === 'online')).length

const isAwaited = (run: Run, computer: Pick<Computer, 'status'>, runs: readonly Run[]): boolean =>
  run.state === 'lost' && computer.status !== 'online' && !runs.some(({ session, createdAt }) => session === run.session && createdAt > run.createdAt)

export function jobPath({ work, choice, session }: Pick<Run, 'work' | 'choice' | 'session'>, known: boolean, factory: boolean) {
  if (work?.key) return factory ? `/work-order/${work.key}` : null
  return known && choice?.kind !== 'thread' ? `/work/${session}` : null
}

export function jobsOn(computer: Pick<Computer, 'id' | 'name' | 'status'>, runs: readonly Run[], sessions: readonly Pick<AgentSession, 'id' | 'title'>[], factory = false): Job[] {
  return runs.filter(run => run.machine === computer.id && (isNow(run) || isAwaited(run, computer, runs))).map(run => {
    const session = sessions.find(item => item.id === run.session)
    const to = jobPath(run, !!session, factory)
    return {
      run: run.id,
      title: jobTitle(run, session?.title, triedIn(run.work)),
      ...(to && { to }),
      says: saysOf(run, computer),
      stops: canBeStopped(run, [computer]) && run.work?.action !== 'deliver',
    }
  })
}

export function jobFocus<T extends { isConnected: boolean }>(links: T[], current: T, heading?: T | null, page?: T | null): T | undefined {
  const at = links.indexOf(current)
  return [...links.slice(at + 1), ...links.slice(0, at).reverse(), heading, page].find(target => target?.isConnected) ?? undefined
}
