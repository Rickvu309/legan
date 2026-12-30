import { createContext, type ComponentProps } from 'react'
import type { actions } from '../../shell/actions.ts'
import type { AgentAccount, AgentId, Computer, MachineRepository } from '../../../../shared/index.ts'
import { AGENT_STATE } from '../../lib/agent/fixes.ts'
import { accountView, keyExpired, type Source } from '../../lib/accounts/accountStates.ts'
import { readyWithoutSignIn, type Account } from '../../lib/accounts/accounts.ts'
import { AGENTS, AGENT_IDS, anyAgent, can, isWindows } from '../../lib/agent/computer.ts'

type ComputersAt = ComponentProps<NonNullable<typeof actions.Computers>>['at']

export const ComputersPlace = createContext<ComputersAt>({ list: '', one: () => '' })

const AGENT_PROBLEM: Record<string, string> = { signed_out: 'Not signed in', sandbox: 'Can’t start', missing: 'Not installed', outdated: 'Needs an update', own_folder: 'Wrong folder', legan_folder: 'Wrong folder', system_folder: 'Wrong folder', codex_folder: 'Wrong folder', unchecked: 'Not checked' }

export const problemWords = (problem: string): string => Object.hasOwn(AGENT_PROBLEM, problem) ? AGENT_PROBLEM[problem]! : AGENT_STATE['not_ready']!.label

export { isWindows }

export const notHereYet = (computer: Partial<Pick<Computer, 'agents' | 'os'>>, id: AgentId): boolean => !!AGENTS[id].on(computer).unsupported

export const ON_WINDOWS = 'Legan doesn’t start work on Windows yet'
export const NOT_WINDOWS = 'Use a Mac or a Linux computer.'

export const problemOf = (computer: Partial<Pick<Computer, 'agents'>>, id: string): string | null => {
  const agent = computer.agents?.find(a => a.id === id)
  return agent ? agent.problem ?? null : 'missing'
}

const quietlyMissing = (computer: Partial<Pick<Computer, 'agents'>>, id: AgentId): boolean => AGENTS[id].byChoice && problemOf(computer, id) === 'missing'

export const agentsShown = (computer: Partial<Pick<Computer, 'agents' | 'os'>>): AgentId[] => AGENT_IDS.filter(id => !quietlyMissing(computer, id) && !notHereYet(computer, id))

const isUnchecked = (computer: Computer, id: AgentId): boolean => problemOf(computer, id) === 'unchecked'

export const commandsFor = (computer: Computer, accounts: readonly AgentAccount[]): AgentId[] =>
  agentsShown(computer).filter(id => problemOf(computer, id) !== 'missing' && !keyExpired(accounts, computer, id))

export function commandsByItself(computer: Computer, accounts: readonly AgentAccount[]): AgentId[] | null {
  const all = commandsFor(computer, accounts)
  const checked = all.filter(id => !isUnchecked(computer, id))
  return all.length && !checked.length ? null : checked
}

const ENDED: ReadonlySet<AgentAccount['state']> = new Set(['signed_out', 'expired'])

export const asksSignIn = (sources: readonly Pick<Source, 'signIn' | 'held'>[]): boolean => sources.every(({ signIn, held }) =>
  signIn || held.every(({ computer, account }) => isUnchecked(computer, account.agent) && ENDED.has(account.state) && !keyExpired([account], computer, account.agent)))

const QUIET: ReadonlySet<string> = new Set(['missing', 'unchecked'])

export function problemState(computer: Pick<Computer, 'os' | 'status'>, id: AgentId, problem: string): { tone: 'pending' | 'neutral'; state: string } {
  const { unsupported } = AGENTS[id].on(computer, problem)
  if (unsupported) return { tone: 'neutral', state: AGENT_STATE[unsupported]!.label }
  const quiet = AGENTS[id].byChoice && QUIET.has(problem)
  return { tone: computer.status === 'online' && !quiet ? 'pending' : 'neutral', state: problemWords(problem) }
}

export const firstShowing = <C extends Partial<Pick<Computer, 'agents' | 'os'>>>(computers: readonly C[], id: AgentId): C | undefined => computers.find(computer => agentsShown(computer).includes(id))

type SignedIn = Pick<Computer, 'id' | 'name' | 'status'> & { agents?: Computer['agents'] | undefined }

export function unusedSignIn({ id: machine, name, status, agents = [] }: SignedIn, id: AgentId, accounts: readonly AgentAccount[]): { state: string; why: string; namesComputer: boolean } | null {
  const own = accounts.find(one => one.machine === machine && one.agent === id)
  const { state, why } = accountView({ name, status, agents, inList: true, lastSeenAt: null, updateAvailable: false }, id, own ?? null)
  return why ? { state, why, namesComputer: own?.method !== 'api_key' } : null
}

export function unreadyState(computer: Partial<Pick<Computer, 'agents' | 'os'>>, id: AgentId, unused: { state: string } | null): { tone: 'pending' | 'neutral'; state: string } {
  const problem = problemOf(computer, id)
  return unused && !problem ? { tone: 'pending', state: unused.state } : problemState({ os: computer.os ?? '', status: 'online' }, id, problem ?? 'missing')
}

export function joinedNote(computer: Partial<Pick<Computer, 'os' | 'pausedAt'>>, lines: readonly { id: AgentId; ok: boolean; missing?: boolean }[], usual: AgentId | undefined): string | null {
  if (isWindows(computer)) return null
  if (computer.pausedAt) return 'It’s paused, so nothing new starts there. Turn on Take new work on its page in Router.'
  const enough = lines.find(({ id, ok }) => ok && id === usual && !AGENTS[id].byChoice)
  const later = lines.find(({ missing }) => missing)
  return enough && later ? `${AGENTS[enough.id].label} is enough to start. You can add ${AGENTS[later.id].label} later.` : null
}

const readyIds = (computer: Computer, accounts: readonly AgentAccount[]) => agentsShown(computer).filter(id => !problemOf(computer, id) && !unusedSignIn(computer, id, accounts))

const NO_FAULT: ReadonlySet<string> = new Set(['signed_out', 'missing'])

type Mark = { tone: 'review' | 'pending' | 'neutral'; label: string }

export function computerMark(computer: Computer, list: readonly Account[], accounts: readonly AgentAccount[] = []): Mark {
  if (computer.status !== 'online') return { tone: 'neutral', label: 'Offline' }
  if (computer.pausedAt) return { tone: 'neutral', label: 'Paused' }
  if (!readyIds(computer, accounts).length && !readyWithoutSignIn(list, { machine: computer.id }).length) {
    const holdsReady = agentsShown(computer).every(id => unusedSignIn(computer, id, accounts) || NO_FAULT.has(problemOf(computer, id)!)) && list.some(({ own, hub, stops }) => own?.heldBy === computer.id && (own.readyOn.length || (hub?.guest && !stops)))
    return holdsReady ? { tone: 'neutral', label: 'Online' } : { tone: 'pending', label: 'Not ready' }
  }
  return { tone: isWindows(computer) ? 'neutral' : 'review', label: 'Online' }
}

const holdsMore = (name: string, whose: string, what: string) => `${name} on that computer is set to your home folder, or to another folder that holds more than ${whose} own files. Legan can’t close it to the work it starts, so it starts ${what} there.`
const SETTINGS = AGENT_IDS.flatMap(id => AGENTS[id].folder ?? [])
const NEW_FOLDER = 'to a new folder in a terminal on that computer, then run a fresh command from Add computer in the same terminal. After that, remove the old computer here.'
const OWN = 'set it to a folder of its own, then restart Legan on that computer.'

const FOLDERS: Record<string, (id: AgentId) => string | null> = {
  own_folder: id => AGENTS[id].folder && `${holdsMore(AGENTS[id].folder, `${AGENTS[id].label}’s`, `none with ${AGENTS[id].label}`)} S${OWN.slice(1)}`,
  legan_folder: () => `${holdsMore('LEGAN_HOME', 'Legan’s', 'no work')} Set it ${NEW_FOLDER}`,
  system_folder: id => AGENTS[id].folder && `A folder setting on that computer (${SETTINGS.join(', ')} or LEGAN_HOME) is set to a system folder, or to a folder that holds one. Legan can’t close it to the work it starts, so it starts no work there. If it is ${SETTINGS.join(' or ')}, ${OWN} If it is LEGAN_HOME, set it ${NEW_FOLDER}`,
  codex_folder: () => `Legan’s own folder on that computer is in a system folder that Codex can always read, so Legan starts no work with Codex there. Use Claude Code, or give Legan a folder outside the system folders: set LEGAN_HOME ${NEW_FOLDER}`,
}

export const folderWords = (id: AgentId, problem: string): string | null => Object.hasOwn(FOLDERS, problem) ? FOLDERS[problem]!(id) : null

const ITS_NEXT = {
  next: () => 'It takes the next version by itself when it’s online and no Legan work runs on it. You don’t need to do anything.',
  brief: 'It takes the next version by itself. You don’t need to do anything.',
}

const NOT_TAKEN = {
  went_back: { ...ITS_NEXT, title: 'Back on an earlier version', says: (left: string, now: string) => `Runner ${left} didn’t stay running here, so this computer went back to ${now}.` },
  not_started: { ...ITS_NEXT, title: 'The new version didn’t start', says: (left: string, now: string) => `Runner ${left} didn’t start when this computer tried it, so it stays on ${now}.` },
  needs_command: {
    title: 'This update needs a command',
    says: (left: string) => `Runner ${left} comes with a newer Node.js, which this computer can’t install by itself.`,
    next: (now: string) => `To update, run this command on it while no Legan work runs there. Until then it goes on with ${now}.`,
    brief: 'To update, run this on it while no Legan work runs there:',
  },
}

export function notTakenWords({ notTaken, runnerVersion }: Partial<Pick<Computer, 'notTaken' | 'runnerVersion'>>): { title: string; says: string; next: string; brief: string } | null {
  if (!notTaken || !runnerVersion || !Object.hasOwn(NOT_TAKEN, notTaken.why)) return null
  const { title, says, next, brief } = NOT_TAKEN[notTaken.why]
  return { title, says: says(notTaken.version, runnerVersion), next: next(runnerVersion), brief }
}

export function updateWords(computer: Partial<Pick<Computer, 'notTaken' | 'runnerVersion' | 'updateCommand'>>): { title: string; text: string } {
  const notTaken = notTakenWords(computer)
  if (notTaken) return { title: notTaken.title, text: `${notTaken.says} ${notTaken.next}` }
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

const NAMES = new Intl.ListFormat('en', { type: 'conjunction' })

function agentWords(computer: Computer, accounts: readonly AgentAccount[], list: readonly Account[]): string {
  const wrong = (id: AgentId): string | null => {
    const problem = problemOf(computer, id)
    if (problem) return problemWords(problem)
    return unusedSignIn(computer, id, accounts)?.state ?? null
  }
  const works = agentsShown(computer).filter(id => !wrong(id) || readyWithoutSignIn(list, { machine: computer.id, agent: id }).length)
  const ready = works.map(id => AGENTS[id].label)
  const rest = agentsShown(computer).flatMap(id => {
    const words = works.includes(id) ? null : wrong(id)
    return words ? [`${AGENTS[id].label} ${words.toLowerCase()}`] : []
  })
  return [...(ready.length ? [`${NAMES.format(ready)} ready`] : []), ...rest].join(', ')
}

function buildWords(computer: Computer, accounts: readonly AgentAccount[]): string {
  if (!computer.repos) return 'needs a Legan update before it can build'
  const connected = accounts.filter(a => a.machine === computer.id && a.state === 'ready' && can(a.agent, 'builds')).length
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
  if (!builds || !readyIds(computer, accounts).length) return `${computer.os}, ${agentWords(computer, accounts, list)}`
  return `${computer.os}, ${buildWords(computer, accounts)}`
}

export function seenLine(computer: Computer, { seen, accounts, list }: { seen: string; accounts?: readonly AgentAccount[] | undefined; list: readonly Account[] }): string {
  if (computer.sameAs) return SAME_COMPUTER
  const at = computer.status === 'online'
    ? computerMark(computer, list, accounts).label !== 'Online' && 'Online.'
    : computer.lastSeenAt ? `Last seen ${seen}.` : 'Not connected yet.'
  const more = computer.pausedAt ? 'Paused for new work.' : isWindows(computer) && `${ON_WINDOWS}.`
  return [at, more].filter(Boolean).join(' ')
}

export const repositoryName = (repo: Pick<MachineRepository, 'key'>): string => repo.key.replace(/^github\.com\//, '')

export const checkWords = (checks: MachineRepository['checks']): string => checks.length
  ? `Checks: ${checks.map(check => check.online ? `${check.name} (uses the internet)` : check.name).join(', ')}`
  : 'No checks yet, so a review shows none.'

export const givenName = (repo: Pick<MachineRepository, 'key' | 'name'>): string | null =>
  repo.name === repositoryName(repo) || repo.key.endsWith('/' + repo.name) ? null : repo.name

export const problemsFirst = (repos: readonly MachineRepository[]): MachineRepository[] => [...repos].sort((a, b) => Number(!!b.problem) - Number(!!a.problem))

export function installAdvice(): string {
  const more = anyAgent({ ability: 'documents', onlyChoice: true })
  return `Legan works through ${anyAgent({})}${more ? `, or ${more} on Linux,` : ''} on a computer that stays on. Install ${more ? 'one' : 'either one'}, sign in, then run this command. Pair only your own computer login.`
}

export function connectedAgain({ name, ids, next = null }: { name: string; ids: ReadonlySet<string>; next?: string | null }, list: readonly Computer[]): Computer | null {
  const named = list.find(one => one.id === next)
  if (named) return named
  const [found, ...more] = list.filter(one => one.name.normalize() === name.normalize() && !ids.has(one.id))
  return found && !more.length ? found : null
}
