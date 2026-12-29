import type { AgentId, AiKind, Computer, SourceRoutes, SourceSetting, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, NEEDS, can, firstAble, isWindows, knowsAgent } from '../../lib/agent/computer.ts'
import { WORK_NAMES } from '../../lib/why/why.ts'
import { factoryOn } from '../../lib/available.ts'
import { isHubSource } from '../../lib/hubs/hubs.ts'
import type { AppState } from '../../lib/store.ts'
import { choicesFor, isAddress, type Account } from '../../lib/accounts/accounts.ts'

type Option = { value: string; label: string; description?: string | undefined; disabled?: boolean }

export type WorkRow = { kind: AiKind; label: string; starts?: 'now'; shown?: (state: Pick<AppState, 'settings' | 'conversation'>) => boolean }

export const WORK_ROWS: readonly WorkRow[] = [
  { kind: 'chat', label: WORK_NAMES.chat },
  { kind: 'document', label: WORK_NAMES.document },
  { kind: 'message', label: WORK_NAMES.message },
  { kind: 'thread', label: WORK_NAMES.thread, shown: state => state.conversation === true },
  { kind: 'factory_chat', label: WORK_NAMES.factory_chat, shown: factoryOn },
  { kind: 'build', label: WORK_NAMES.build, starts: 'now', shown: factoryOn },
]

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

export function routeOf(row: WorkRow, routes: SourceRoutes | undefined): SourceSetting | null {
  const route = routes?.[row.kind]
  const needs = NEEDS[row.kind]
  return route && (!needs || can(route.agent, needs) || !knowsAgent(route.agent)) ? route : null
}

export const inUse = (route: SourceSetting | null, accounts: readonly Account[]): SourceSetting | null => route && isHubSource(route.source, 'guest') && !accountOf(route, accounts) ? null : route

export const accountOf = (route: SourceSetting | null, accounts: readonly Account[]): Account | null => accounts.find(one => one.source === route?.source) ?? null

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

export function lineOf(row: WorkRow, route: SourceSetting | null, accounts: readonly Account[]): string | null {
  if (!route?.source) return null
  const account = accountOf(route, accounts)
  if (!account) return `This ${goneName(route)} is no longer on your computers. ${row.starts === 'now' ? 'Builds can’t start' : 'New work waits'} until you choose another.`
  const { stops, called, mayStillWork, price, paid, canPick, cost } = account
  if (!stops) return price
  if (row.starts === 'now') return `${stops}. Builds can’t start with this ${called}.`
  return `${stops}. New work ${mayStillWork ? 'may wait' : 'waits'} for this ${called}.${paid && canPick ? ` ${cost}.` : ''}`
}
