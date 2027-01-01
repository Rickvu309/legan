import type { HubPlan } from '../../../../../shared/index.ts'
import type { PlanMove } from '../hubCalls.ts'

export type Extra = Pick<PlanMove, 'from' | 'accounts' | 'go'>

type Send = (plan: HubPlan, computers: string[], leftOut: string[], extra: Extra) => Promise<void>

type Pair = NonNullable<Extra['accounts']>[string]

export type PlanList = { change: (plan: HubPlan, machine: string, joins: boolean) => Promise<void>; pair: (plan: HubPlan, old: string, pair: Pair) => Promise<void>; go: (plan: HubPlan) => Promise<void> }

const wanted = ({ computers }: HubPlan): string[] => computers.filter(({ reason }) => reason !== 'removed').map(({ machine }) => machine)

const pairsIn = ({ from }: HubPlan): NonNullable<Extra['accounts']> =>
  Object.fromEntries(Object.entries(from?.accounts ?? {}).map(([old, { to, also, paid }]) => [old, { to, ...(also && { also }), ...(paid && { paid: true as const }) }]))

export function planList(now: () => HubPlan | undefined, send: Send): PlanList {
  let presses = new Map<string, boolean>()
  let pairs = new Map<string, Pair>()
  let goes = false
  let drawn: HubPlan
  let sending: Promise<void> = Promise.resolve()
  let next: Promise<void> | null = null

  const go = async () => {
    next = null
    const [mine, pressed, paired, moves, newest] = [drawn, presses, pairs, goes, now()]
    presses = new Map()
    pairs = new Map()
    goes = false
    const known = newest?.id === mine.id ? newest : mine
    const computers = new Set(wanted(known))
    for (const [machine, joins] of pressed) if (joins) computers.add(machine)
    else computers.delete(machine)
    await send(mine, [...computers], [...pressed].filter(([, joins]) => !joins).map(([machine]) => machine), { ...(paired.size && known.from && { from: known.from.machine, accounts: { ...pairsIn(known), ...Object.fromEntries(paired) } }), ...(moves && { go: true }) })
  }

  const queue = (plan: HubPlan) => {
    drawn = plan
    next ??= sending.catch(() => {}).then(go)
    sending = next
    return next
  }

  return {
    change(plan, machine, joins) {
      presses.set(machine, joins)
      return queue(plan)
    },
    pair(plan, old, pair) {
      pairs.set(old, pair)
      return queue(plan)
    },
    go(plan) {
      goes = true
      return queue(plan)
    },
  }
}
