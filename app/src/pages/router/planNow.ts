import type { HubPlan } from '../../../../shared/index.ts'
import { getState, subscribe, update } from '../../lib/store.ts'

export const FORGET_MS = 30_000

export type PlanNews = { plan: HubPlan | null; ended: readonly string[]; elsewhere: boolean }

const isAsNew = (record: HubPlan | undefined, answer: HubPlan): boolean => !!record && record.press >= answer.press

export function newestPlan(record: HubPlan | undefined, news: PlanNews | undefined): HubPlan | undefined {
  const live = record && news?.ended.includes(record.id) ? undefined : record
  return news?.plan && !isAsNew(live, news.plan) ? news.plan : live
}

export const planNow = (): HubPlan | undefined => newestPlan(getState().hubPlans?.[0], getState().hubPlanNews)

const tell = (more: Partial<PlanNews>) => update(({ hubPlanNews }) => ({ hubPlanNews: { plan: null, ended: [], elsewhere: false, ...hubPlanNews, ...more } }))

export function planAnswered(plan: HubPlan): void {
  const forget = () => {
    stop()
    clearTimeout(timer)
    if (getState().hubPlanNews?.plan === plan) tell({ plan: null })
  }
  const look = () => {
    const { hubPlans, hubPlanNews } = getState()
    if (hubPlanNews?.plan !== plan || isAsNew(hubPlans?.[0], plan)) forget()
  }
  tell({ plan, elsewhere: false })
  const stop = subscribe(look)
  const timer = setTimeout(forget, FORGET_MS)
  look()
}

export function forgetAnswer(): void {
  if (getState().hubPlanNews?.plan) tell({ plan: null })
}

export function planEnded(id: string, elsewhere: boolean): void {
  const { plan, ended = [] } = getState().hubPlanNews ?? {}
  tell({ ended: [...ended.filter(one => one !== id), id], elsewhere, ...(plan?.id === id && { plan: null }) })
}

export const hasEndedHere = (id: string): boolean => {
  const news = getState().hubPlanNews
  return !!news && news.ended.at(-1) === id && !news.elsewhere
}

export function hideEnd(): void {
  if (getState().hubPlanNews?.elsewhere) tell({ elsewhere: false })
}
