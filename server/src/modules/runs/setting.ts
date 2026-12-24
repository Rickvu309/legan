import { z } from 'zod'
import type { AgentId, AiKind, SourceSetting, WorkKind } from '../../../../shared/index.ts'

const agent = z.enum(['claude', 'codex'])
const model = z.string().regex(/^[a-z0-9][a-z0-9._:-]{0,63}$/i)
const route = z.object({ agent, source: z.string().min(1).max(200).nullable(), model: model.nullable().catch(null) })

const SET_BY: Partial<Record<WorkKind, AiKind>> = { test: 'build' }

const part = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined)

export function defaultAgent(settings: unknown): { agent: AgentId; model: string | null } {
  const chosen = agent.catch('claude').parse(part(settings, 'agent'))
  return { agent: chosen, model: model.nullable().catch(null).parse(part(part(settings, 'models'), chosen) ?? null) }
}

export function settingFor(kind: WorkKind, settings: unknown): SourceSetting {
  const set = route.safeParse(part(part(settings, 'routes'), SET_BY[kind] ?? kind))
  return set.success ? set.data : { ...defaultAgent(settings), source: null }
}

export function defaultComputer(settings: unknown): string | null {
  const id = part(settings, 'machine')
  return typeof id === 'string' ? id : null
}
