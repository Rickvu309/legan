import { z } from 'zod'
import type { AccountOrder, AgentId, AiKind, OrderEntry, SourceRoutes, SourceSetting, WorkKind } from '../../../../shared/index.ts'
import { can, firstAble, isAgent } from '../../platform/agents/agentList.ts'
import { modelName } from '../machines/index.ts'
import type { Holds } from '../../platform/holders/holders.ts'
import { NEEDS } from './rule.ts'

const agent = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).transform(id => id as AgentId)
const route = z.object({ agent, source: z.string().min(1).max(200).nullable(), model: modelName.nullable().catch(null), machine: z.string().optional().catch(undefined) })

const SET_BY: Partial<Record<WorkKind, AiKind>> = { test: 'build' }

export const part = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

export function defaultAgent(settings: unknown, only?: AgentId): { agent: AgentId; model: string | null } {
  const chosen = only ?? agent.catch('claude').parse(part(settings, 'agent'))
  return { agent: chosen, model: modelName.nullable().catch(null).parse(part(part(settings, 'models'), chosen) ?? null) }
}

export const savedFor = (kind: WorkKind, settings: unknown) => route.safeParse(part(part(settings, 'routes'), SET_BY[kind] ?? kind)).data ?? null

export const namedIn = (kind: WorkKind, settings: unknown): AgentId => (savedFor(kind, settings) ?? defaultAgent(settings)).agent

const FOLLOWS_DEFAULT: ReadonlySet<WorkKind> = new Set(['thread', 'factory_chat'])

export function agentFor(kind: WorkKind, settings: unknown): AgentId | undefined {
  const needs = NEEDS[kind]
  const usual = part(settings, 'agent')
  return needs && (FOLLOWS_DEFAULT.has(kind) && isAgent(usual) && can(usual, needs) ? usual : firstAble(needs))
}

export function settingFor(kind: WorkKind, settings: unknown, outside: Holds | null = null, ended: (source: string | null) => boolean = () => false): SourceSetting {
  const set = savedFor(kind, settings)
  const needs = NEEDS[kind]
  const only = agentFor(kind, settings)
  const found = set && (!needs || can(set.agent, needs)) && !ended(set.source) ? set : { ...defaultAgent(settings, only), source: null }
  return outside && found.source === null && isAgent(found.agent) && !outside(found.agent) ? { ...defaultAgent(settings, firstAble('outsideText')), source: null } : found
}

type Named = { source: string; agent: AgentId }
type Moved = { routes?: SourceRoutes; order?: AccountOrder }

export const listOf = (settings: unknown, agentOf: string): unknown[] => {
  const list = part(part(settings, 'order'), agentOf)
  return Array.isArray(list) ? list : []
}

const entry = z.object({
  source: z.string().min(1).max(200),
  account: z.string().regex(/^[\w-]{1,64}$/).optional(),
  paid: z.object({ at: z.iso.datetime(), rev: z.number().int().min(1).optional() }).optional(),
})

export const readEntry = (value: unknown): OrderEntry | null => entry.safeParse(value).data ?? null

export const sameEntry = (a: Pick<OrderEntry, 'source' | 'account'>, b: Pick<OrderEntry, 'source' | 'account'>): boolean => a.source === b.source && a.account === b.account

export function readOrder(settings: unknown): AccountOrder {
  return Object.fromEntries(Object.keys((part(settings, 'order') ?? {}) as object).filter(isAgent).flatMap(of => {
    const entries = listOf(settings, of).flatMap(value => readEntry(value) ?? [])
    return entries.length ? [[of, entries]] : []
  }))
}

function movedNames(settings: unknown, nameOf: (named: Named) => string | null): Moved | null {
  const routes = Object.entries((part(settings, 'routes') ?? {}) as Record<string, unknown>)
  const orders = Object.keys((part(settings, 'order') ?? {}) as object)
  const next = (value: unknown, of: unknown): string | null => {
    const source = part(value, 'source')
    return typeof source === 'string' && typeof of === 'string' ? nameOf({ source, agent: of as AgentId }) : null
  }
  const routeOf = (set: unknown) => next(set, part(set, 'agent'))
  const moved: Moved = {
    ...(routes.some(([, set]) => routeOf(set) !== null) && { routes: Object.fromEntries(routes.map(([kind, set]) => [kind, routeOf(set) === null ? set : { ...(set as SourceSetting), source: routeOf(set) }])) }),
    ...(orders.some(of => listOf(settings, of).some(value => next(value, of) !== null)) && { order: Object.fromEntries(orders.map(of => {
      const entries = listOf(settings, of).map(value => (next(value, of) === null ? value : { ...(value as OrderEntry), source: next(value, of) }) as OrderEntry)
      return [of, entries.filter((one, at) => entries.findIndex(other => sameEntry(other, one)) === at)]
    })) }),
  }
  return Object.keys(moved).length ? moved : null
}

export const movedHub = (settings: unknown, from: string, to: string): Moved | null =>
  movedNames(settings, ({ source, agent: of }) => (source === `${of}/hub/${from}` ? `${of}/hub/${to}` : null))

export const movedSource = (settings: unknown, from: string, to: string): Moved | null =>
  movedNames(settings, ({ source }) => (source === from ? to : null))

export function movedComputer(settings: unknown, from: string, to: string): { machine?: string; routes?: SourceRoutes } | null {
  const routes = Object.entries((part(settings, 'routes') ?? {}) as Record<string, unknown>)
  const names = (set: unknown) => part(set, 'machine') === from
  const moved = {
    ...(defaultComputer(settings) === from && { machine: to }),
    ...(routes.some(([, set]) => names(set)) && { routes: Object.fromEntries(routes.map(([kind, set]) => [kind, names(set) ? { ...(set as SourceSetting), machine: to } : set])) }),
  }
  return Object.keys(moved).length ? moved : null
}

export function defaultComputer(settings: unknown): string | null {
  const id = part(settings, 'machine')
  return typeof id === 'string' ? id : null
}
