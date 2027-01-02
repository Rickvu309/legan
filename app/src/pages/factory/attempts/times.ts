import type { AgentRun, WorkAttempt } from '../../../../../shared/index.ts'
import { AGENT_NAME } from '../../../lib/agent/agentSession.ts'
import { said } from '../../../lib/agent/computer.ts'
import { now as clockNow, whenText } from '../kit/clock.ts'

type Attempt = Pick<WorkAttempt, 'state' | 'startedAt' | 'endedAt' | 'target'>
type Run = Pick<AgentRun, 'state' | 'claimedAt' | 'lostAt' | 'endedAt'>

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export function span(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return plural(seconds, 'second')
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return plural(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  return [plural(hours, 'hour'), ...(minutes % 60 ? [plural(minutes % 60, 'minute')] : [])].join(' ')
}

const two = (n: number) => String(n).padStart(2, '0')

export function clock(ms: number): string {
  const all = Math.max(0, Math.floor(ms / 1000))
  const [hours, minutes, seconds] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60]
  return hours ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`
}

export const isTicking = (state: WorkAttempt['state']): boolean => state === 'running' || state === 'stopping'

export function workedMs(runs: readonly Run[], now: number): number | null {
  const worked = runs.flatMap(({ state, claimedAt, lostAt, endedAt }) => {
    const end = endedAt ?? lostAt
    return claimedAt && (end || isTicking(state)) ? [Math.max(0, (end ? Date.parse(end) : now) - Date.parse(claimedAt))] : []
  })
  return worked.length ? worked.reduce((sum, ms) => sum + ms, 0) : null
}

export function placeOf({ machineName, accountMachine, accountMachineName, machine, agent }: WorkAttempt['target']): string {
  return `${said(`${machineName}, ${AGENT_NAME[agent]}`)}${accountMachine === machine ? '' : ` on ${accountMachineName}`}`
}

const LIVE: ReadonlySet<WorkAttempt['state']> = new Set(['queued', 'running', 'stopping', 'waiting_input'])

export const isLive = (state: WorkAttempt['state']): boolean => LIVE.has(state)

export function workingTime(attempt: Attempt, runs: readonly Run[], now: Date = clockNow()): string | null {
  if (isLive(attempt.state)) return null
  const worked = workedMs(runs, now.getTime()) ?? (attempt.endedAt && !runs.length ? Date.parse(attempt.endedAt) - Date.parse(attempt.startedAt) : null)
  return worked !== null && worked >= 0 ? span(worked) : null
}

export function timeLine(attempt: Attempt, runs: readonly Run[], now: Date = clockNow()): string {
  const place = placeOf(attempt.target)
  if (isLive(attempt.state)) return place
  const worked = workingTime(attempt, runs, now)
  return [whenText(attempt.startedAt, { now }), ...(worked === null ? [] : [worked]), place].join(', ')
}
