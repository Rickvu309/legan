import type { Computer, HubPlan, HubPlanBefore, HubPlanComputer, HubPlanHub } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, update } from '../../../lib/store.ts'
import type { hubCalls } from '../hubCalls.ts'

export type PlanCalls = Pick<typeof hubCalls, 'before' | 'plan' | 'planAgain' | 'endPlan'>
type HubState = Omit<HubPlanHub, 'machine'>

const [ASKED, ENDS] = ['2026-12-30T10:00:00.000Z', '2027-01-29T10:00:00.000Z']

export const entry = (machine: string, state: HubPlanComputer['state'], reason: HubPlanComputer['reason'] = null): HubPlanComputer => ({ machine, state, reason })

export const planOf = (computers: HubPlanComputer[], hub: Partial<HubPlanHub> = {}): HubPlan => ({ id: 'plan-1', hub: { machine: 'desktop', state: 'turning_on', reason: null, ...hub }, computers, askedAt: ASKED, endsAt: ENDS })

let plans = 0

export const ownPlan = (plan: HubPlan): HubPlan => ({ ...plan, id: `plan-${++plans}` })

const plainly = ({ id, os }: Computer): HubPlanComputer => /windows/i.test(os) ? entry(id, 'left_out', 'windows') : entry(id, 'joining')

export type PlanServer = { calls: PlanCalls; asked: [string, ...unknown[]][] }

export function planServer(known: readonly HubPlanComputer[] = [], hub: HubState = { state: 'turning_on', reason: null }): PlanServer {
  const asked: PlanServer['asked'] = []
  const all = (machine: string) => (getState().computers ?? []).filter(({ id }) => id !== machine).map(computer => known.find(one => one.machine === computer.id) ?? plainly(computer))
  const before = async (machine: string): Promise<HubPlanBefore> => ({ hub: { machine, ...hub }, computers: all(machine) })
  return {
    asked,
    calls: {
      before,
      plan: async (machine, computers, leftOut = []) => {
        asked.push(['plan', machine, [...computers], ...(leftOut.length ? [[...leftOut]] : [])])
        const now = getState().hubPlans?.[0]
        const plan = { ...planOf(all(machine).filter(one => computers.includes(one.machine)), { machine, ...hub }), id: now?.hub.machine === machine ? now.id : ownPlan(planOf([])).id, askedAt: new Date(Date.parse(ASKED) + asked.length).toISOString() }
        update(({ hubs }) => ({
          hubPlans: [plan],
          hubs: hubs!.map(one => {
            const left = [...new Set([...(one.leftOut ?? []), ...leftOut])].filter(id => !computers.includes(id))
            const { leftOut: _, ...rest } = one
            return one.machine === machine ? { ...rest, ...(left.length && { leftOut: left }) } : one
          }),
        }))
        return plan
      },
      planAgain: async (_plan, machine) => { asked.push(['again', machine]) },
      endPlan: async () => {
        asked.push(['end'])
        update({ hubPlans: [] })
      },
    },
  }
}

export const planGone = async (): Promise<never> => { throw new ApiError({ code: 'hub_plan_gone', message: 'This setup has ended.', status: 404 }) }

export const planMoves = (more: Partial<HubPlan>) => update(({ hubPlans }) => ({ hubPlans: hubPlans!.map(plan => ({ ...plan, ...more })) }))
