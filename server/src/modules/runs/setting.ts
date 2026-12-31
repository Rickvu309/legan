import { z } from 'zod'
import type { AgentId, AiKind, SourceRoutes, SourceSetting, WorkKind } from '../../../../shared/index.ts'
import { can, firstAble, isAgent } from '../../platform/agents/agentList.ts'
import { modelName } from '../machines/index.ts'
import type { Holds } from '../../platform/holders/holders.ts'
import { NEEDS } from './rule.ts'

const agent = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).transform(id => id as AgentId)
const route = z.object({ agent, source: z.string().min(1).max(200).nullable(), model: modelName.nullable().catch(null), machine: z.string().optional().catch(undefined) })

const SET_BY: Partial<Record<WorkKind, AiKind>> = { test: 'build' }

const part = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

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

export function movedRoutes(settings: unknown, from: string, to: string, name = (agentOf: unknown, at: string) => `${agentOf}/hub/${at}`): SourceRoutes | null {
  const routes = Object.entries((part(settings, 'routes') ?? {}) as Record<string, unknown>)
  const named = (set: unknown) => part(set, 'source') === name(part(set, 'agent'), from)
  if (!routes.some(([, set]) => named(set))) return null
  return Object.fromEntries(routes.map(([kind, set]) => [kind, named(set) ? { ...(set as SourceSetting), source: name(part(set, 'agent'), to) } : set]))
}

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
