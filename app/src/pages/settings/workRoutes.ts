import type { AgentAccount, AgentId, AiKind, Computer, SourceRoutes, SourceSetting, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, chosenComputer, isWindows } from '../../lib/agent/computer.ts'
import { WORK_NAMES } from '../../lib/why/why.ts'
import { factoryOn } from '../../lib/available.ts'
import type { AppState } from '../../lib/store.ts'
import { sourcesOf, type Source } from './accountStates.ts'

type Option = { value: string; label: string; description?: string | undefined; disabled?: boolean }

export type WorkRow = { kind: AiKind; label: string; only?: AgentId; starts?: 'now'; shown?: (state: Pick<AppState, 'settings' | 'conversation'>) => boolean }

export const WORK_ROWS: readonly WorkRow[] = [
  { kind: 'chat', label: WORK_NAMES.chat },
  { kind: 'document', label: WORK_NAMES.document },
  { kind: 'message', label: WORK_NAMES.message },
  { kind: 'thread', label: WORK_NAMES.thread, only: 'claude', shown: state => state.conversation === true },
  { kind: 'factory_chat', label: WORK_NAMES.factory_chat, only: 'claude', shown: factoryOn },
  { kind: 'build', label: WORK_NAMES.build, starts: 'now', shown: factoryOn },
]

export const DEFAULT = 'default'

export type Choosable = Source & { source: string }

export function choosable(computers: readonly Computer[], accounts: readonly AgentAccount[]): Choosable[] {
  const seen = new Set<string>()
  return sourcesOf(computers, accounts).filter((one): one is Choosable => {
    if (!one.source || seen.has(one.source) || one.held.every(({ computer }) => isWindows(computer))) return false
    seen.add(one.source)
    return true
  })
}

export function defaultChoices(computer: Pick<ThisComputer, 'machine'>, list: readonly Computer[]): { chosen: string; computers: Computer[] } | null {
  const chosen = chosenComputer(computer, list)?.id
  const computers = list.filter(one => !isWindows(one) || one.id === chosen)
  return chosen && computers.length > 1 ? { chosen, computers } : null
}

const NOT_OFFERED: ReadonlySet<Source['situation']> = new Set(['disconnected', 'different_sign_in'])

const paused = ({ takesWork, situation }: Source): boolean => situation === 'ready' && !takesWork

const stateOf = (one: Source): string | null => (paused(one) ? 'Its computer is paused' : one.takesWork ? null : one.state)

const named = (one: Source): string => (one.label === one.who ? one.who : `${one.label}, ${one.who}`)

export function routeOf(row: WorkRow, routes: SourceRoutes | undefined): SourceSetting | null {
  const route = routes?.[row.kind]
  return route && AGENT_IDS.includes(route.agent) && (!row.only || route.agent === row.only) ? route : null
}

export const accountOf = (route: SourceSetting | null, accounts: readonly Choosable[]): Choosable | null => accounts.find(one => one.source === route?.source) ?? null

export const valueOf = (route: SourceSetting | null): string => (route ? route.source ?? route.agent : DEFAULT)

export function optionsFor(row: WorkRow, route: SourceSetting | null, accounts: readonly Choosable[], usual: AgentId): Option[] {
  const offered = accounts.filter(one => !row.only || one.agent === row.only)
  const names = offered.map(named)
  const missing = route && !offered.some(one => one.source === route.source)
  return [
    { value: DEFAULT, label: `Default (${AGENTS[row.only ?? usual].label})` },
    ...offered.map((one, i) => ({
      value: one.source,
      label: names.indexOf(names[i]!) === names.lastIndexOf(names[i]!) ? names[i]! : `${names[i]} on ${one.held[0]!.computer.name}`,
      description: stateOf(one) ?? (one.paidByUse ? 'Charged per use' : undefined),
      disabled: NOT_OFFERED.has(one.situation) && one.source !== route?.source,
    })),
    ...(missing ? [{ value: valueOf(route), label: route.source ? 'Account not found' : AGENTS[route.agent].label, disabled: true }] : []),
  ]
}

export function lineOf(row: WorkRow, route: SourceSetting | null, accounts: readonly Choosable[]): string | null {
  if (!route?.source) return null
  const account = accountOf(route, accounts)
  if (!account) return `This account is no longer on your computers. ${row.starts === 'now' ? 'Builds can’t start' : 'New work waits'} until you choose another.`
  const state = stateOf(account)
  if (!state) return account.paidByUse ? account.price : null
  if (row.starts === 'now') return `${state}. Builds can’t start with this account.`
  return `${state}. New work ${account.situation === 'expired' ? 'may wait' : 'waits'} for this account.`
}
