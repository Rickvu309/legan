import type { AgentId, Computer, SourceSetting, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, NEEDS, can, firstAble, isWindows } from '../../lib/agent/computer.ts'
import { WORK_ROWS, accountOf, inUse, routeOf, type WorkRow } from '../../lib/defaultAgent/workRows.ts'
import type { AppState } from '../../lib/store.ts'
import { choicesFor, isAddress, type Account } from '../../lib/accounts/accounts.ts'

export { WORK_ROWS, accountOf, inUse, routeOf, type WorkRow }

type Option = { value: string; label: string; description?: string | undefined; disabled?: boolean }

export const DEFAULT = 'default'

export const defaultAgents = (saved: AgentId): Option[] => [
  ...AGENT_IDS.map(value => ({ value, label: AGENTS[value].label })),
  ...(AGENT_IDS.includes(saved) ? [] : [{ value: saved, label: AGENTS[saved].label, disabled: true }]),
]

export const savedComputer = (computer: Pick<ThisComputer, 'machine'> | undefined, list: readonly Computer[]): Computer | null => list.find(one => one.id === computer?.machine) ?? null

export function takesDefault(computer: Pick<ThisComputer, 'machine'> | undefined, list: readonly Computer[]): boolean {
  const saved = savedComputer(computer, list)
  return !saved || isWindows(saved)
}

export function defaultChoices(computer: Pick<ThisComputer, 'machine'>, list: readonly Computer[]): { chosen: string | null; computers: Computer[] } | null {
  const chosen = savedComputer(computer, list)?.id ?? null
  const computers = list.filter(one => !isWindows(one) || one.id === chosen)
  return computers.length > 1 ? { chosen, computers } : null
}

export const valueOf = (route: SourceSetting | null): string => (route ? route.source ?? route.agent : DEFAULT)

const goneName = ({ source }: SourceSetting): 'address' | 'account' => (isAddress(source) ? 'address' : 'account')

export function optionsFor(row: WorkRow, route: SourceSetting | null, accounts: readonly Account[], usual: AgentId): Option[] {
  const missing = route && !accountOf(route, accounts)
  const needs = NEEDS[row.kind]
  return [
    { value: DEFAULT, label: `Default (${AGENTS[needs && !can(usual, needs) ? firstAble(needs) : usual].label})` },
    ...choicesFor(row.kind, accounts, route?.source),
    ...(missing ? [{ value: valueOf(route), label: !route.source ? AGENTS[route.agent].label : goneName(route) === 'address' ? 'Address not found' : 'Account not found', disabled: true }] : []),
  ]
}

export function computerFor({ machine }: Pick<SourceSetting, 'machine'>, { source, hub }: Pick<Account, 'source' | 'hub'>, { computers, agentAccounts, aiSources }: Partial<Pick<AppState, 'computers' | 'agentAccounts' | 'aiSources'>>): Computer | null {
  const holds = hub ? hub.users.includes(machine ?? '') : [...agentAccounts?.filter(one => one.state !== 'disconnected') ?? [], ...aiSources ?? []].some(one => one.source === source && one.machine === machine)
  return holds ? computers?.find(({ id }) => id === machine) ?? null : null
}

export function setToLine({ status, pausedAt }: Pick<Computer, 'status' | 'pausedAt'>, name: string): string {
  const missing = [status !== 'online' && 'on', pausedAt && 'no longer paused'].filter(Boolean).join(' and ')
  return `Set to run on ${name}${missing && ` when it’s ${missing}`}.`
}

export function lineOf(row: WorkRow, route: SourceSetting | null, accounts: readonly Account[]): string | null {
  if (!route?.source) return null
  const account = accountOf(route, accounts)
  if (!account) return `This ${goneName(route)} is no longer on your computers. ${row.starts === 'now' ? 'Builds can’t start' : 'New work waits'} until you choose another.`
  const { stops, called, mayStillWork, price, paid, canPick, cost } = account
  if (!stops) return price
  if (row.starts === 'now') return `${stops}. Builds can’t start with this ${called}.`
  return `${stops}. New work ${mayStillWork ? 'may wait' : 'waits'} for this ${called}.${paid && canPick ? ` ${cost}.` : ''}`
}
