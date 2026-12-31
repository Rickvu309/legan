import { useEffect, useState } from 'react'
import type { HubPlan, HubPlanBefore } from '../../../../../shared/index.ts'
import type { ApiError } from '../../../lib/remote/index.ts'
import { getState, subscribe } from '../../../lib/store.ts'
import { failedText, hubCalls } from '../hubCalls.ts'
import { forgetAnswer, hasEndedHere, planAnswered, planEnded, planNow } from '../planNow.ts'
import { pairFor, type CostYes } from './costYes.ts'
import { planList } from './planList.ts'
import { shortName } from './words.ts'

export const isGone = (error: unknown): boolean => (error as Partial<ApiError>).code === 'hub_plan_gone'

export function askedText(error: unknown, otherwise: string): string {
  if ((error as Partial<ApiError>).code !== 'hub_turning_on') return failedText(error, otherwise)
  const { computers } = getState()
  return `${shortName(computers?.find(({ id }) => id === planNow()?.hub.machine)?.name ?? 'Your computer')} is turning on its hub. Wait a moment, then choose again.`
}

export type Asking = { busy: boolean; failed: string | null; ask: (run: () => Promise<unknown>, otherwise: string) => Promise<boolean>; told: (run: () => Promise<unknown>, otherwise: string) => Promise<void> }

export function useAsking(): Asking {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const told: Asking['told'] = async (run, otherwise) => {
    if (busy) throw new Error(otherwise)
    setBusy(true)
    setFailed(null)
    try {
      await run()
    } catch (error) {
      if (isGone(error)) return
      const text = askedText(error, otherwise)
      setFailed(text)
      throw new Error(text, { cause: error })
    } finally {
      setBusy(false)
    }
  }
  return { busy, failed, told, ask: (run, otherwise) => told(run, otherwise).then(() => true, () => false) }
}

async function onPlan<T>(id: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isGone(error)) planEnded(id, true)
    throw error
  }
}

class Settled extends Error {}

const list = planList(planNow, async ({ id, hub }, computers, leftOut, extra) => {
  if (hasEndedHere(id)) throw new Settled()
  const plan = await onPlan(id, () => hubCalls.plan(hub.machine, computers, leftOut, id, extra))
  if (plan) planAnswered(plan)
  else planEnded(id, false)
})

export async function addTo(plan: HubPlan, machine: string): Promise<'added' | 'settled' | 'gone'> {
  try {
    await list.change(plan, machine, true)
    return 'added'
  } catch (error) {
    if (error instanceof Settled) return 'settled'
    if (isGone(error)) return 'gone'
    throw error
  }
}

export async function leaveOut(plan: HubPlan, machine: string): Promise<{ left: boolean; failed: string | null }> {
  try {
    await list.change(plan, machine, false)
    return { left: true, failed: null }
  } catch (error) {
    return { left: false, failed: error instanceof Settled || isGone(error) ? null : askedText(error, 'Legan couldn’t leave it out. Try again.') }
  }
}

export const askAgain = (plan: string, machine: string): Promise<void> => onPlan(plan, () => hubCalls.planAgain(plan, machine))

const settled = async (run: Promise<void>): Promise<void> => {
  try {
    await run
  } catch (error) {
    if (!(error instanceof Settled)) throw error
  }
}

export const pairWith = (plan: HubPlan, old: string, to: string, yes: CostYes | null): Promise<void> => settled(list.pair(plan, old, pairFor(old, to, yes)))

export async function payOnHub(hub: string, agent: string, account: string, yes: CostYes): Promise<void> {
  const { to, also, paid } = pairFor(agent, account, yes)
  if (paid) await hubCalls.payCosts(hub, agent, { to, ...(also && { also }), paid })
}

export const startMove = (plan: HubPlan): Promise<void> => settled(list.go(plan))

export const hurryMove = (id: string): Promise<void> => onPlan(id, () => hubCalls.planNow(id))

export async function goBack(id: string): Promise<void> {
  await hubCalls.endPlan(id)
  forgetAnswer()
}

const CHANGED_MS = 10_000

const changed = (id: string): Promise<void> => new Promise(done => {
  const look = () => {
    const plan = planNow()
    if (plan?.id === id && !plan.from?.stays) return
    stop()
    clearTimeout(timer)
    done()
  }
  const stop = subscribe(look)
  const timer = setTimeout(() => {
    stop()
    done()
  }, CHANGED_MS)
  look()
})

export async function leaveMove(id: string): Promise<'over' | 'goes_back'> {
  await goBack(id)
  await changed(id)
  return planNow()?.id === id ? 'goes_back' : 'over'
}

export async function endPlan(id: string): Promise<void> {
  await hubCalls.endPlan(id)
  planEnded(id, false)
}

export async function startWith(hub: string, { computers, leftOut }: { computers: readonly string[]; leftOut: readonly string[] }, from?: string): Promise<void> {
  const plan = await (from === undefined ? hubCalls.plan(hub, computers, leftOut) : hubCalls.plan(hub, computers, leftOut, undefined, { from }))
  if (!plan) return
  planAnswered(plan)
  if (plan.hub.state === 'off') await askAgain(plan.id, hub)
}

export type BeforeRead = { before: HubPlanBefore | null; failed: string | null; again: () => void }

export function useBefore(hub: string | undefined, changed: string, from?: string): BeforeRead {
  const [read, setRead] = useState<{ hub: string; before: HubPlanBefore | null; failed: string | null } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (hub === undefined) return
    let here = true
    hubCalls.before(hub, from).then(before => { if (here) setRead({ hub, before, failed: before ? null : 'Legan couldn’t check your other computers. Try again.' }) },
      (error: unknown) => { if (here) setRead({ hub, before: null, failed: failedText(error, 'Legan couldn’t check your other computers. Try again.') }) })
    return () => { here = false }
  }, [hub, from, changed, tries])
  const mine = read?.hub === hub ? read : null
  return {
    before: mine?.before ?? null, failed: mine?.failed ?? null,
    again: () => {
      setRead(null)
      setTries(n => n + 1)
    },
  }
}
