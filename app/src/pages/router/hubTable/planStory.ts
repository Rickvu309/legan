import type { Computer, HubPlan, HubPlanBefore, HubPlanComputer, HubPlanFrom, HubPlanHub } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { planNow } from '../planNow.ts'
import type { hubCalls } from '../hubCalls.ts'

export type PlanCalls = Pick<typeof hubCalls, 'before' | 'plan' | 'planAgain' | 'planNow' | 'endPlan' | 'payCosts'>
type HubState = Omit<HubPlanHub, 'machine'>

const [ASKED, ENDS] = ['2026-12-30T10:00:00.000Z', '2027-01-29T10:00:00.000Z']

export const entry = (machine: string, state: HubPlanComputer['state'], reason: HubPlanComputer['reason'] = null): HubPlanComputer => ({ machine, state, reason })

export const planOf = (computers: HubPlanComputer[], hub: Partial<HubPlanHub> = {}): HubPlan => ({ id: 'plan-1', hub: { machine: 'desktop', state: 'turning_on', reason: null, ...hub }, computers, press: 1, askedAt: ASKED, endsAt: ENDS })

export const fromOf = (more: Partial<HubPlanFrom> = {}): HubPlanFrom => ({ machine: 'desktop', state: 'on', reason: null, go: true, endedAt: null, stays: false, accounts: {}, missing: [], jobs: [], teammates: 0, ...more })

let plans = 0

export const ownPlan = (plan: HubPlan): HubPlan => ({ ...plan, id: `plan-${++plans}` })

const plainly = ({ id, os }: Computer): HubPlanComputer => /windows/i.test(os) ? entry(id, 'left_out', 'windows') : entry(id, 'joining')

export type PlanServer = { calls: PlanCalls; asked: [string, ...unknown[]][]; over: boolean; recordMs: number }

export function planServer(known: readonly HubPlanComputer[] = [], hub: HubState = { state: 'turning_on', reason: null }): PlanServer {
  const asked: PlanServer['asked'] = []
  const all = (machine: string) => (getState().computers ?? []).filter(({ id }) => id !== machine).map(computer => known.find(one => one.machine === computer.id) ?? plainly(computer))
  const before = async (machine: string, from?: string): Promise<HubPlanBefore> => ({ hub: { machine, ...hub }, computers: all(machine).filter(one => one.machine !== from), ...(from && { from: fromOf({ machine: from, go: false }) }) })
  const server: PlanServer = {
    asked, over: false, recordMs: 0,
    calls: {
      before,
      plan: async (machine, computers, leftOut = [], changes, move = {}) => {
        asked.push(['plan', machine, [...computers], ...(leftOut.length ? [[...leftOut]] : []), ...(Object.keys(move).length ? [move] : [])])
        const now = planNow()
        if (changes && (server.over || now?.id !== changes)) return planGone()
        const old = now?.hub.machine === machine ? now.from : undefined
        const from = old ?? (move.from === undefined ? undefined : fromOf({ machine: move.from, go: false }))
        const pairs = move.accounts && Object.fromEntries(Object.entries(move.accounts).map(([id, { to, also, paid }]) => [id, { to, ...(also && { also }), paid: paid ? { at: ASKED } : null }]))
        const plan = { ...planOf(all(machine).filter(one => computers.includes(one.machine)), { machine, ...hub }), ...(from && { from: { ...from, go: from.go || !!move.go, accounts: pairs ?? from.accounts, missing: from.missing.filter(({ pair }) => pair === null || !pairs?.[pair]) } }), id: now?.hub.machine === machine ? now.id : ownPlan(planOf([])).id, press: 1 + asked.length }
        const record = () => update(({ hubs }) => ({
          hubPlans: [plan],
          hubs: hubs!.map(one => {
            const left = [...new Set([...(one.leftOut ?? []), ...leftOut])].filter(id => !computers.includes(id))
            const { leftOut: _, ...rest } = one
            return one.machine === machine ? { ...rest, ...(left.length && { leftOut: left }) } : one
          }),
        }))
        if (server.recordMs) setTimeout(record, server.recordMs)
        else record()
        return plan
      },
      planAgain: async (_plan, machine) => { asked.push(['again', machine]) },
      planNow: async () => {
        asked.push(['now'])
        planMoves({ from: { ...planNow()!.from!, state: 'turning_off' } })
      },
      endPlan: async () => {
        asked.push(['end'])
        update({ hubPlans: [] })
      },
      payCosts: async (machine, agent, yes) => {
        asked.push(['costs', machine, agent, yes])
        update(({ hubs }) => ({ hubs: hubs!.map(one => one.machine === machine && one.asks ? { ...one, asks: one.asks.filter(ask => ask.agent !== agent) } : one) }))
      },
    },
  }
  return server
}

export const planGone = async (): Promise<never> => { throw new ApiError({ code: 'hub_plan_gone', message: 'This setup has ended.', status: 409 }) }

export const planMoves = (more: Partial<HubPlan>) => update(({ hubPlans }) => ({ hubPlans: hubPlans!.map(plan => ({ ...plan, ...more })) }))
