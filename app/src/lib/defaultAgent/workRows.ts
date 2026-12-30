import type { AiKind, SourceRoutes, SourceSetting } from '../../../../shared/index.ts'
import type { Account } from '../accounts/accounts.ts'
import { NEEDS, can, knowsAgent } from '../agent/computer.ts'
import { factoryOn } from '../available.ts'
import { isHubSource } from '../hubs/hubs.ts'
import type { AppState } from '../store.ts'
import { WORK_NAMES } from '../why/why.ts'

export type WorkRow = { kind: AiKind; label: string; starts?: 'now'; shown?: (state: Pick<AppState, 'settings' | 'conversation'>) => boolean }

export const WORK_ROWS: readonly WorkRow[] = [
  { kind: 'chat', label: WORK_NAMES.chat },
  { kind: 'document', label: WORK_NAMES.document },
  { kind: 'message', label: WORK_NAMES.message },
  { kind: 'thread', label: WORK_NAMES.thread, shown: state => state.conversation === true },
  { kind: 'factory_chat', label: WORK_NAMES.factory_chat, shown: factoryOn },
  { kind: 'build', label: WORK_NAMES.build, starts: 'now', shown: factoryOn },
]

export function routeOf(row: WorkRow, routes: SourceRoutes | undefined): SourceSetting | null {
  const route = routes?.[row.kind]
  const needs = NEEDS[row.kind]
  return route && (!needs || can(route.agent, needs) || !knowsAgent(route.agent)) ? route : null
}

export const inUse = (route: SourceSetting | null, accounts: readonly Account[]): SourceSetting | null => route && isHubSource(route.source, 'guest') && !accountOf(route, accounts) ? null : route

export const accountOf = (route: SourceSetting | null, accounts: readonly Account[]): Account | null => accounts.find(one => one.source === route?.source) ?? null
