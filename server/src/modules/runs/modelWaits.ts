import type { SourcePlace } from '../../../../shared/index.ts'
import { allLack, costs, follow, unpaidWith } from './accountOrder.ts'
import { listsModel, modelLabel, takesModel } from './chosenModel.ts'
import type { Held, Placed, RuleFacts, WaitsFor } from './rule.ts'

const OTHER_REASONS: ReadonlySet<WaitsFor['state']> = new Set(['rests', 'no_model', 'choose', 'only_by_choice', 'not_in_order', 'no_place', 'personal_plan'])

function withoutModel({ bound, picked }: Held, facts: RuleFacts): Held {
  const { model: _model, byOrder, anySource, source, account, brought, ...rest } = bound
  if (!byOrder) return { picked, bound: { ...rest, source: anySource ? null : source, ...(account !== undefined && { account }), ...(brought && { brought }) } }
  const next = follow(bound.agent, byOrder.was, facts)
  const to = next ? next.place : byOrder.was
  return { picked, bound: { ...rest, source: to.source, ...(to.account !== undefined && { account: to.account }), ...((next || byOrder.was.brought) && { brought: true }) } }
}

const YES_FIRST: ReadonlySet<WaitsFor['state']> = new Set(['not_in_order', 'no_place'])

function costing({ bound }: Held, model: string, facts: RuleFacts): Pick<WaitsFor, 'paid' | 'unpaid'> {
  if (facts.order?.[bound.agent]?.length) {
    const unpaid = bound.free && bound.only === null ? unpaidWith(bound.agent, facts, bound) : null
    return unpaid === null ? {} : { unpaid }
  }
  const paid = facts.places.find(place => place.agent === bound.agent && place.owner === facts.starter && place.hub === undefined && !place.guest && place.on && place.state === 'ready' && costs(place) && listsModel(place, model))
  return paid ? { paid: paid.label } : {}
}

export function becauseOfModel(placed: Placed, held: Held, facts: RuleFacts, place: (held: Held, facts: RuleFacts) => Placed): Placed {
  const { bound } = held
  const { waits } = placed
  const { model } = bound
  const lacking = model !== undefined && waits && YES_FIRST.has(waits.state) ? allLack(bound.agent, bound, facts, bound) : null
  if (lacking) return { ...placed, waits: { state: 'no_model', computer: lacking.machineName, ...(lacking.custom && { name: lacking.label }), model: modelLabel(model ?? '') } }
  if (model !== undefined && waits?.state === 'no_model') return { ...placed, waits: { ...waits, ...costing(held, model, facts) } }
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
