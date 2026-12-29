import { createContext, type ComponentProps } from 'react'
import type { actions } from '../../shell/actions.ts'
import type { AgentAccount, AgentId, Computer, MachineRepository } from '../../../../shared/index.ts'
import { readyWithoutSignIn, type Account } from '../../lib/accounts/accounts.ts'
import { AGENTS, AGENT_IDS, can, isWindows } from '../../lib/agent/computer.ts'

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

const quietlyMissing = (computer: Partial<Pick<Computer, 'agents'>>, id: AgentId): boolean => AGENTS[id].byChoice && problemOf(computer, id) === 'missing'

export const notHereYet = (computer: { os?: string | undefined }, id: AgentId): boolean => isWindows(computer) && !can(id, 'windows')

export const agentsShown = (computer: Partial<Pick<Computer, 'agents' | 'os'>>): AgentId[] => AGENT_IDS.filter(id => !quietlyMissing(computer, id) && !notHereYet(computer, id))

const readyIds = (computer: Computer) => agentsShown(computer).filter(id => !problemOf(computer, id))

const NO_FAULT: ReadonlySet<string> = new Set(['signed_out', 'missing'])

type Mark = { tone: 'review' | 'pending' | 'neutral'; label: string }

export function computerMark(computer: Computer, list: readonly Account[]): Mark {
  if (computer.status !== 'online') return { tone: 'neutral', label: 'Offline' }
  if (computer.pausedAt) return { tone: 'neutral', label: 'Paused' }
  if (!readyIds(computer).length && !readyWithoutSignIn(list, { machine: computer.id }).length) {
    const holdsReady = agentsShown(computer).every(id => NO_FAULT.has(problemOf(computer, id)!)) && list.some(({ own, hub, stops }) => own?.heldBy === computer.id && (own.readyOn.length || (hub?.guest && !stops)))
    return holdsReady ? { tone: 'neutral', label: 'Online' } : { tone: 'pending', label: 'Not ready' }
  }
  return { tone: isWindows(computer) ? 'neutral' : 'review', label: 'Online' }
}

const NOT_TAKEN = {
  went_back: { title: 'Back on an earlier version', says: (left: string, now: string) => `Runner ${left} didn’t stay running here, so this computer went back to ${now}.` },
  not_started: { title: 'The new version didn’t start', says: (left: string, now: string) => `Runner ${left} didn’t start when this computer tried it, so it stays on ${now}.` },
}

export function notTakenWords({ notTaken, runnerVersion }: Partial<Pick<Computer, 'notTaken' | 'runnerVersion'>>): { title: string; says: string } | null {
  if (!notTaken || !runnerVersion || !Object.hasOwn(NOT_TAKEN, notTaken.why)) return null
  const { title, says } = NOT_TAKEN[notTaken.why]
  return { title, says: says(notTaken.version, runnerVersion) }
}

export function updateWords(computer: Partial<Pick<Computer, 'notTaken' | 'runnerVersion' | 'updateCommand'>>): { title: string; text: string } {
  const notTaken = notTakenWords(computer)
  if (notTaken) return { title: notTaken.title, text: `${notTaken.says} It takes the next version by itself when it’s online and no Legan work runs on it. You don’t need to do anything.` }
  const { runnerVersion, updateCommand } = computer
  return {
    title: 'Update available',
    text: [
      runnerVersion && `This computer has runner ${runnerVersion}.`,
      'It updates by itself when it’s online and no Legan work runs on it.',
      updateCommand && 'To update now, run this command on it. Wait until no Legan work runs there, because the update stops that work. The computer keeps its settings.',
    ].filter(Boolean).join(' '),
  }
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function agentWords(computer: Computer, list: readonly Account[]): string {
  const works = agentsShown(computer).filter(id => !problemOf(computer, id) || readyWithoutSignIn(list, { machine: computer.id, agent: id }).length)
  const ready = works.map(id => AGENTS[id].label)
  const rest = agentsShown(computer).flatMap(id => {
    const problem = works.includes(id) ? null : problemOf(computer, id)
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

export const SAME_COMPUTER = 'Is this the same computer?'

export function computerLine(computer: Computer, { seen, builds, accounts = [], list = [] }: { seen: string; builds: boolean; accounts?: readonly AgentAccount[] | undefined; list?: readonly Account[] }): string {
  if (computer.sameAs) return SAME_COMPUTER
  if (!computer.lastSeenAt) return 'Not connected yet'
  if (computer.status !== 'online') return computer.pausedAt ? `Paused. Last seen ${seen}.` : `Last seen ${seen}. Wake it, or start Legan on it again.`
  if (computer.pausedAt) return 'Paused. Running work finishes. Nothing new starts here.'
  if (isWindows(computer)) return `${computer.os}. ${ON_WINDOWS}.`
  if (!builds || !readyIds(computer).length) return `${computer.os}, ${agentWords(computer, list)}`
  return `${computer.os}, ${buildWords(computer, accounts)}`
}

export const repositoryName = (repo: Pick<MachineRepository, 'key'>): string => repo.key.replace(/^github\.com\//, '')

export const checkWords = (checks: MachineRepository['checks']): string => checks.length
  ? `Checks: ${checks.map(check => check.online ? `${check.name} (uses the internet)` : check.name).join(', ')}`
  : 'No checks yet, so a review shows none.'

export const givenName = (repo: Pick<MachineRepository, 'key' | 'name'>): string | null =>
  repo.name === repositoryName(repo) || repo.key.endsWith('/' + repo.name) ? null : repo.name

export const problemsFirst = (repos: readonly MachineRepository[]): MachineRepository[] => [...repos].sort((a, b) => Number(!!b.problem) - Number(!!a.problem))
