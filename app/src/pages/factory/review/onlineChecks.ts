import type { Computer, WorkAttempt, WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'

type Waiting = { reason: string | null } | null

export type OnlineChecks = {
  commands: string[]
  decides: string[]
  cut: boolean
  waits: boolean
  offers: boolean
  install: string | null
  reinstalls: boolean
  movable: boolean
}

const wordsOf = (command: string): string[] => command.split(/[\s;&|()<>"'`=]+/).map(word => word.replace(/^\.\//, ''))

const INSTALL_SETTINGS = new Set(['.npmrc', '.yarnrc.yml', '.pnpmfile.cjs', 'bunfig.toml', 'pip.conf'])

function decidingFiles({ checks, files, touched = [], packages }: WorkEvidence, install: string | null): string[] {
  const runs = install ? checks : checks.slice(checks.findIndex(check => check.online))
  const named = new Set([...runs.map(check => check.command), install ?? ''].flatMap(wordsOf))
  const decides = touched.filter(({ how }) => how === 'decides').map(({ path }) => path)
  const changedBy = (holds: (name: string) => boolean) => files.filter(({ path, from }) => holds(path) || (from && holds(from))).map(({ path }) => path)
  const listed = (packages?.changed ?? []).flatMap(name => {
    const now = changedBy(one => one === name)
    return now.length ? now : [name]
  })
  const installs = install ? [...listed, ...changedBy(name => INSTALL_SETTINGS.has(name.slice(name.lastIndexOf('/') + 1)))] : []
  return [...new Set([...decides, ...changedBy(name => named.has(name)), ...installs])]
}

const waitsForYes = ({ online, status, waits }: WorkCheck): boolean => !!waits || (!!online && status === 'not_run')

export function onlineOf({ evidence, repository }: Pick<WorkAttempt, 'evidence' | 'repository'>, computer: Pick<Computer, 'repos'> | undefined): OnlineChecks | null {
  if (!evidence) return null
  const held = computer?.repos?.find(one => one.key === repository)
  const online = evidence.checks.filter(check => check.online)
  const install = evidence.packages && evidence.checks.length ? held?.install ?? null : null
  if (!online.length && !install) return null
  return {
    commands: online.map(check => check.command),
    decides: decidingFiles(evidence, install),
    cut: !!(evidence.left?.files || evidence.left?.touched),
    waits: evidence.checks.some(waitsForYes),
    offers: online.length > 0,
    install,
    reinstalls: evidence.again?.install?.status === 'passed',
    movable: online.length > 0 && !!held && !held.install,
  }
}

const FAILED: Partial<Record<string, string>> = { stopped: 'You stopped the checks', install_failed: 'The install failed', too_late: 'You decided before the results came' }

export type PressSays = { look: 'none' | 'busy' | 'open'; says: string; why?: string }

export function pressSays({ press, evidence }: Pick<WorkAttempt, 'press' | 'evidence'>, machine: string, waiting: Waiting = null): PressSays | null {
  if (press?.state === 'running') return waiting
    ? { look: 'busy', says: `Waiting for ${machine}`, ...(waiting.reason && { why: waiting.reason }) }
    : { look: 'busy', says: `Running on ${machine}`, why: 'You can leave this page.' }
  if (press?.state === 'failed') return { look: 'open', says: FAILED[String(press.reason)] ?? 'The checks didn’t finish', ...(press.error && press.reason !== 'stopped' && { why: press.error }) }
  return evidence?.checks.some(waitsForYes) ? { look: 'none', says: 'Not run yet' } : null
}
