import type { HubPlan } from '../../../../../shared/index.ts'

type Send = (plan: HubPlan, computers: string[], leftOut: string[]) => Promise<void>

export type PlanList = { change: (plan: HubPlan, machine: string, joins: boolean) => Promise<void> }

const wanted = ({ computers }: HubPlan): string[] => computers.filter(({ reason }) => reason !== 'removed').map(({ machine }) => machine)

export function planList(now: () => HubPlan | undefined, send: Send): PlanList {
  let presses = new Map<string, boolean>()
  let drawn: HubPlan
  let sending: Promise<void> = Promise.resolve()
  let next: Promise<void> | null = null

  const go = async () => {
    next = null
    const [mine, pressed, newest] = [drawn, presses, now()]
    presses = new Map()
    const computers = new Set(wanted(newest?.id === mine.id ? newest : mine))
    for (const [machine, joins] of pressed) if (joins) computers.add(machine)
    else computers.delete(machine)
    await send(mine, [...computers], [...pressed].filter(([, joins]) => !joins).map(([machine]) => machine))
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
