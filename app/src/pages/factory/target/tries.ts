import type { CheckTry, Computer, MachineRepository, WorkCheck } from '../../../../../shared/index.ts'
import { CHECK, plural, unknownChecks } from '../review/words.ts'

type Look = 'good' | 'bad' | 'open' | 'busy' | 'none'
type Shown = { look: Look; says: string; why?: string }
type Waiting = { reason: string | null } | null

export const saysOf = (checks: readonly WorkCheck[]): string => {
  if (checks.every(check => check.status === 'passed')) return checks.length === 1 ? 'The check passed' : `All ${checks.length} checks passed`
  if (checks.every(check => check.status === 'not_run')) return checks.length === 1 ? 'The check didn’t run' : 'No check ran'
  const [first, ...more] = checks.filter(check => check.status === 'failed')
  return [
    ...(first ? [more.length ? `${plural(more.length + 1, 'check', 'checks')} failed` : `${first.name} failed`] : []),
    ...(['timed_out', 'not_run', 'passed'] as const).flatMap(status => {
      const n = checks.filter(check => check.status === status).length
      return n ? [`${n} ${CHECK[status].counted}`] : []
    }),
    ...unknownChecks(checks),
  ].join(', ')
}

const lookOf = (checks: readonly WorkCheck[]): Look => {
  if (checks.every(({ status }) => status === 'passed')) return 'good'
  return checks.some(({ status }) => status === 'failed' || status === 'timed_out') ? 'bad' : 'open'
}

const FAILED: Partial<Record<string, string>> = { fetch_failed: 'Couldn’t get the newest commit', stopped: 'The checks were stopped' }

type Held = Pick<MachineRepository, 'defaultBranch' | 'checks'>

export const branchOf = (tried: CheckTry | undefined, { defaultBranch }: Pick<Held, 'defaultBranch'>): string => tried?.branch ?? defaultBranch ?? 'the default branch'

export function shownOf(tried: CheckTry | undefined, { defaultBranch, checks: held }: Held, waiting: Waiting = null): Shown {
  const branch = branchOf(undefined, { defaultBranch })
  if (!tried) return { look: 'none', says: 'Not tried yet', why: `Runs ${held.length === 1 ? 'the check' : 'the checks'} on the newest commit of ${branch}, with no agent.` }
  const { state, reason, error, install, checks } = tried
  if (state === 'running') return waiting ? { look: 'busy', says: 'Waiting to start', ...(waiting.reason && { why: waiting.reason }) } : { look: 'busy', says: 'Running the checks', why: `On the newest commit of ${branch}. You can leave this page.` }
  if (state === 'failed') return { look: 'open', says: FAILED[String(reason)] ?? 'The checks didn’t finish', ...(error && reason !== 'stopped' && { why: error }) }
  if (install && install.status !== 'passed') return { look: 'bad', says: 'The install failed', why: 'No check ran, because the packages aren’t there.' }
  return { look: lookOf(checks), says: saysOf(checks) }
}

export function blockOf({ name, pausedAt, status, commands }: Computer): { says: string; fix?: { label: string; at: string } } | null {
  if (pausedAt) return { says: `${name} is paused.`, fix: { label: 'Resume', at: 'title' } }
  if (status === 'offline') return { says: `${name} is offline.` }
  if (commands === false) return { says: `${name} can’t run checks, because its safety sandbox can’t start.`, fix: { label: 'How to fix', at: 'commands' } }
  return null
}

export const subjectOf = (machine: string, repository: string, last: CheckTry | undefined): string => JSON.stringify([machine, repository, last?.run ?? null])
