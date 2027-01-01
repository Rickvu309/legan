import type { SourcePlace } from '../../../../shared/index.ts'
import { follow } from './accountOrder.ts'
import { modelLabel, takesModel } from './chosenModel.ts'
import type { Held, Placed, RuleFacts, WaitsFor } from './rule.ts'

const OTHER_REASONS: ReadonlySet<WaitsFor['state']> = new Set(['rests', 'no_model', 'choose', 'only_by_choice', 'not_in_order', 'no_place', 'personal_plan'])

function withoutModel({ bound, picked }: Held, facts: RuleFacts): Held {
  const { model: _model, byOrder, anySource, source, account, brought, ...rest } = bound
  if (!byOrder) return { picked, bound: { ...rest, source: anySource ? null : source, ...(account !== undefined && { account }), ...(brought && { brought }) } }
  const next = follow(bound.agent, byOrder.was, facts)
  const to = next ? next.place : byOrder.was
  return { picked, bound: { ...rest, source: to.source, ...(to.account !== undefined && { account: to.account }), ...((next || byOrder.was.brought) && { brought: true }) } }
}

export function becauseOfModel(placed: Placed, held: Held, facts: RuleFacts, place: (held: Held, facts: RuleFacts) => Placed): Placed {
  const { bound } = held
  const { waits } = placed
  const { model } = bound
  if (model === undefined || !waits || OTHER_REASONS.has(waits.state)) return placed
  const other = place(withoutModel(held, facts), facts)
  const instead = other.waits ? undefined : facts.computers.find(({ id }) => id === other.machine)?.name
  if (instead === undefined) return placed
  const has = [...facts.places, ...facts.named ?? []].filter(one => one.agent === bound.agent && takesModel(one, bound))
  const isItself = (one: SourcePlace) => one.machineName === waits.computer && one.source === placed.source && !one.custom && one.hub === undefined
  const isOnly = has.every(isItself) && has.some(one => one.models?.includes(model))
  if (!isOnly && has.some(one => one.machine === other.machine)) return placed
  return { ...placed, waits: { ...waits, model: modelLabel(model), instead, ...(!isOnly && { several: true as const }) } }
}
