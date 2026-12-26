import { createContext, type ComponentProps } from 'react'
import type { actions } from '../../shell/actions.ts'
import type { AgentAccount, Computer, MachineRepository } from '../../../../shared/index.ts'
import type { Account } from '../../lib/accounts/accounts.ts'
import { AGENTS, AGENT_IDS, isWindows } from '../../lib/agent/computer.ts'
import { agentIssue } from '../../lib/agent/fixes.ts'

type ComputersAt = ComponentProps<NonNullable<typeof actions.Computers>>['at']

export const ComputersPlace = createContext<ComputersAt>({ list: '', one: () => '' })

const AGENT_PROBLEM: Record<string, string> = { signed_out: 'Not signed in', sandbox: 'Can’t start', missing: 'Not installed', outdated: 'Needs an update', own_folder: 'Wrong folder', legan_folder: 'Wrong folder', system_folder: 'Wrong folder', codex_folder: 'Wrong folder' }

export const problemWords = (problem: string): string => Object.hasOwn(AGENT_PROBLEM, problem) ? AGENT_PROBLEM[problem]! : 'Not ready'

export { isWindows }

export const ON_WINDOWS = 'Legan doesn’t start work on Windows yet'
export const NOT_WINDOWS = 'Use a Mac or a Linux computer.'

export const problemOf = (computer: Partial<Pick<Computer, 'agents'>>, id: string): string | null => {
  const agent = computer.agents?.find(a => a.id === id)
  return agent ? agent.problem ?? null : 'missing'
}

const readyIds = (computer: Computer) => AGENT_IDS.filter(id => !problemOf(computer, id))

const NO_FAULT: ReadonlySet<string> = new Set(['signed_out', 'missing'])

type Mark = { tone: 'review' | 'pending' | 'neutral'; label: string }

export function computerMark(computer: Computer, list: readonly Account[]): Mark {
  if (computer.status !== 'online') return { tone: 'neutral', label: 'Offline' }
  if (computer.pausedAt) return { tone: 'neutral', label: 'Paused' }
  if (!readyIds(computer).length && !list.some(({ own }) => own?.readyOn.includes(computer.id))) {
    const holdsReady = AGENT_IDS.every(id => NO_FAULT.has(problemOf(computer, id)!)) && list.some(({ own, hub, stops }) => own?.heldBy === computer.id && (own.readyOn.length || (hub?.guest && !stops)))
    return holdsReady ? { tone: 'neutral', label: 'Online' } : { tone: 'pending', label: 'Not ready' }
  }
  return { tone: isWindows(computer) ? 'neutral' : 'review', label: 'Online' }
}

type FixStep = { title: string; text: string; command?: string }

export function sandboxSteps(os: string | null | undefined): FixStep[] {
  const [install, allow] = agentIssue({ agents: { claude: { version: null, state: 'sandbox' } } }, 'claude')!.steps
  const title = 'Install bubblewrap and socat'
  const text = 'The safety sandbox is made with these two small tools.'
  const ubuntu = /^ubuntu\b/i.test(os ?? '')
  if (!ubuntu && !/^debian\b/i.test(os ?? '')) return [{ title, text: `${text} Install them on that computer with your system’s package manager.` }]
  const packages = { title, text: `${text} Run this on that computer.`, command: `${install!.command} socat` }
  return ubuntu ? [packages, allow!] : [packages]
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function agentWords(computer: Computer): string {
  const ready = readyIds(computer).map(id => AGENTS[id].label)
  const rest = AGENT_IDS.flatMap(id => {
    const problem = problemOf(computer, id)
    return problem ? [`${AGENTS[id].label} ${problemWords(problem).toLowerCase()}`] : []
  })
  return [...(ready.length ? [`${ready.join(' and ')} ready`] : []), ...rest].join(', ')
}

function buildWords(computer: Computer, accounts: readonly AgentAccount[]): string {
  if (!computer.repos) return 'needs a Legan update before it can build'
  const connected = accounts.filter(a => a.machine === computer.id && a.state === 'ready').length
  return [
    computer.repos.length ? counted(computer.repos.length, 'repository', 'repositories') : 'no repositories yet',
    connected ? `${counted(connected, 'account', 'accounts')} connected` : 'no account connected',
    ...(computer.commands === false ? ['can’t run commands'] : []),
  ].join(', ')
}

export function computerLine(computer: Computer, { seen, builds, accounts = [] }: { seen: string; builds: boolean; accounts?: readonly AgentAccount[] | undefined }): string {
  if (!computer.lastSeenAt) return 'Not connected yet'
  if (computer.status !== 'online') return computer.pausedAt ? `Paused. Last seen ${seen}.` : `Last seen ${seen}. Wake it, or start Legan on it again.`
  if (computer.pausedAt) return 'Paused. Running work finishes. Nothing new starts here.'
  if (isWindows(computer)) return `${computer.os}. ${ON_WINDOWS}.`
  if (!builds || !readyIds(computer).length) return `${computer.os}, ${agentWords(computer)}`
  return `${computer.os}, ${buildWords(computer, accounts)}`
}

export const repositoryName = (repo: Pick<MachineRepository, 'key'>): string => repo.key.replace(/^github\.com\//, '')

export const checkWords = (checks: MachineRepository['checks']): string => checks.length
  ? `Checks: ${checks.map(check => check.online ? `${check.name} (uses the internet)` : check.name).join(', ')}`
  : 'No checks yet, so a review shows none.'

export const givenName = (repo: Pick<MachineRepository, 'key' | 'name'>): string | null =>
  repo.name === repositoryName(repo) || repo.key.endsWith('/' + repo.name) ? null : repo.name

export const problemsFirst = (repos: readonly MachineRepository[]): MachineRepository[] => [...repos].sort((a, b) => Number(!!b.problem) - Number(!!a.problem))
