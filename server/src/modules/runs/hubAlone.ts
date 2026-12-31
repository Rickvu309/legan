import type { AgentId, AiKind, WorkKind } from '../../../../shared/index.ts'
import { holdsByList } from '../../platform/holders/holders.ts'
import { NO_AI } from './rule.ts'
import { part, readOrder, settingFor } from './setting.ts'

const KINDS: readonly AiKind[] = ['chat', 'document', 'message']
const IN_THE_FACTORY: readonly AiKind[] = ['factory_chat', 'build']

export type Known = { settings: unknown; features: unknown; talks: boolean; waiting: readonly { agent: string; kind: WorkKind }[] }

const factoryIsOn = (features: unknown): boolean => ['value', 'features', 'factory', 'enabled'].reduce(part, features) === true

function unsetKinds({ settings, features, talks }: Known): { kind: AiKind; agent: AgentId }[] {
  return [...KINDS, ...(talks ? ['thread' as const] : []), ...(factoryIsOn(features) ? IN_THE_FACTORY : [])].flatMap(kind => [null, holdsByList].flatMap(outside => {
    const { agent, source } = settingFor(kind, settings, outside)
    return source === null ? [{ kind, agent }] : []
  }))
}

export function newWorkOf(known: Known, agent: AgentId): AiKind[] {
  const unset = readOrder(known.settings)[agent] ? [] : unsetKinds(known)
  const waiting = known.waiting.filter(one => !NO_AI.has(one.kind))
  return [...new Set([...unset, ...waiting].flatMap(one => (one.agent === agent ? [one.kind as AiKind] : [])))].toSorted()
}
