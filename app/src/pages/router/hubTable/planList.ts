import type { HubPlan } from '../../../../../shared/index.ts'

type Send = (hub: string, computers: string[], leftOut: string[]) => Promise<HubPlan | null>

type Last = { id: string; at: number; computers: string[] }

export type PlanList = { change: (plan: HubPlan, machine: string, joins: boolean) => Promise<void> }

const wanted = ({ computers }: HubPlan): string[] => computers.filter(({ reason }) => reason !== 'removed').map(({ machine }) => machine)

const at = ({ askedAt }: HubPlan): number => Date.parse(askedAt)

export function planList(send: Send): PlanList {
  let presses = new Map<string, boolean>()
  let drawn: HubPlan
  let last: Last | null = null
  let sending: Promise<void> = Promise.resolve()
  let next: Promise<void> | null = null

  const go = async () => {
    next = null
    const [plan, now] = [drawn, presses]
    presses = new Map()
    const computers = new Set(last?.id === plan.id && last.at > at(plan) ? last.computers : wanted(plan))
    for (const [machine, joins] of now) if (joins) computers.add(machine)
    else computers.delete(machine)
    const list = [...computers]
    const answer = await send(plan.hub.machine, list, [...now].filter(([, joins]) => !joins).map(([machine]) => machine))
    last = answer ? { id: answer.id, at: at(answer), computers: wanted(answer) } : { id: plan.id, at: Infinity, computers: list }
  }

  return {
    change(plan, machine, joins) {
      drawn = plan
      presses.set(machine, joins)
      next ??= sending.catch(() => {}).then(go)
      sending = next
      return next
    },
  }
}
