import type { AgentId, SourcePick } from '../../../../shared/index.ts'
import { isAddress, type Account } from '../../lib/accounts/accounts.ts'
import { pickOf } from '../../lib/order/order.ts'
import { AGENTS, AGENT_IDS, agentOf, knowsAgent, modelsOf } from '../../lib/agent/computer.ts'

export type ByHand = { chosen?: true }

export type Touched = { source?: string; agent: AgentId; model: string | null; usualModel?: boolean | undefined; machine?: string | null | undefined } & ByHand

export const byHand = (agent: AgentId): ByHand => (AGENTS[agent].byChoice ? { chosen: true } : {})

export const NEW_WORK = 'new_work'

const clicks = new Map<string, AgentId>()

export function pickedHere(place: string, agent: AgentId): void {
  clicks.set(place, agent)
}

export function pickUsed(place: string): void {
  clicks.delete(place)
}

export const byHandAt = (place: string, agent: AgentId): ByHand => (clicks.get(place) === agent ? byHand(agent) : {})

type Ran = { agent?: AgentId | undefined; asked: string | null; source: string | null }

export const startPick = (touched: Touched | null | undefined): SourcePick | null => touched?.source ? { ...pickOf({ source: touched.source }, { source: touched.source }), ...(touched.machine && { machine: touched.machine }), ...(touched.chosen && { chosen: true }) } : touched
  ? { agent: touched.agent, model: touched.model, ...(touched.model && touched.usualModel !== undefined && { usualModel: touched.usualModel }), ...(touched.machine && { machine: touched.machine }), ...(touched.chosen && { chosen: true }) }
  : null

export function followUpPick(ran: Ran | null, sessionModel: string | null | undefined, touched: Touched | null = null): SourcePick | null {
  if (touched && (touched.source || touched.machine || touched.agent !== ran?.agent)) return startPick(touched)
  if (isAddress(ran?.source)) return null
  const model = touched?.model ?? sessionModel
  if (!ran?.agent || !model || model === ran.asked) return null
  return { agent: ran.agent, model }
}

export function modelStill(target: Parameters<typeof modelsOf>[0], agent: AgentId | undefined, saved: string | null | undefined): string | null {
  if (!saved || !agent || !knowsAgent(agent)) return saved ?? null
  const offers = (id: AgentId) => modelsOf(target, id).some(({ value }) => value === saved)
  const unreported = AGENTS[agent].reports && !agentOf(target, agent).models?.length
  return offers(agent) || (unreported && !AGENT_IDS.some(id => id !== agent && offers(id))) ? saved : null
}

type Sendable = { requestId: string; agent: AgentId; model: string | null; machineId: string; pick?: SourcePick }

type Chosen = { agent: AgentId; model: string | null; usualModel?: true }

export const chosenIn = ({ agent, pick }: Pick<Sendable, 'agent' | 'pick'>): Chosen => ({ agent, model: pick?.model ?? null, ...(pick?.usualModel && { usualModel: true }) })

export function sentTo<Input extends Sendable>(input: Input, source: string, to: Pick<Account, 'agent' | 'computer' | 'ownModel'> | undefined, models: { usual: Partial<Record<string, string>>; before: readonly Chosen[] }, requestId: string): Input {
  const agent = to?.agent ?? input.agent
  const mark = byHand(agent)
  if (input.pick?.source === source && input.pick.pickedAccount && input.pick.chosen === mark.chosen) return input
  const chosen = [...models.before, chosenIn(input)].findLast(one => one.agent === agent && one.model)
  const model = to?.ownModel ? null : chosen?.model ?? (Object.hasOwn(models.usual, agent) ? models.usual[agent] : null) ?? null
  return { ...input, requestId, agent, model, machineId: to?.computer?.id ?? input.machineId, pick: { ...pickOf({ source }, { source }), ...(model && { model, ...((!chosen || chosen.usualModel) && { usualModel: true as const }) }), ...mark } }
}
