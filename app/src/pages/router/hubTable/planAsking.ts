import { useEffect, useState } from 'react'
import type { HubPlan, HubPlanBefore } from '../../../../../shared/index.ts'
import type { ApiError } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { failedText, hubCalls } from '../hubCalls.ts'
import { planList } from './planList.ts'
import { shortName } from './words.ts'

export const isGone = (error: unknown): boolean => (error as Partial<ApiError>).code === 'hub_plan_gone'

export function askedText(error: unknown, otherwise: string): string {
  if ((error as Partial<ApiError>).code !== 'hub_turning_on') return failedText(error, otherwise)
  const { hubPlans, computers } = getState()
  return `${shortName(computers?.find(({ id }) => id === hubPlans?.[0]?.hub.machine)?.name ?? 'Your computer')} is turning on its hub. Wait a moment, then choose again.`
}

export type Asking = { busy: boolean; failed: string | null; ask: (run: () => Promise<unknown>, otherwise: string) => Promise<boolean> }

export function useAsking(): Asking {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  return {
    busy, failed,
    async ask(run, otherwise) {
      if (busy) return false
      setBusy(true)
      setFailed(null)
      try {
        await run()
        return true
      } catch (error) {
        if (isGone(error)) return true
        setFailed(askedText(error, otherwise))
        return false
      } finally {
        setBusy(false)
      }
    },
  }
}

const list = planList((hub, computers, leftOut) => hubCalls.plan(hub, computers, leftOut))

export const addTo = (plan: HubPlan, machine: string): Promise<void> => list.change(plan, machine, true)

export async function leaveOut(plan: HubPlan, machine: string): Promise<string | null> {
  try {
    await list.change(plan, machine, false)
    return null
  } catch (error) {
    return askedText(error, 'Legan couldn’t leave it out. Try again.')
  }
}

export async function startWith(hub: string, { computers, leftOut }: { computers: readonly string[]; leftOut: readonly string[] }): Promise<void> {
  const plan = await hubCalls.plan(hub, computers, leftOut)
  if (plan?.hub.state === 'off') await hubCalls.planAgain(plan.id, hub)
}

export type BeforeRead = { before: HubPlanBefore | null; failed: string | null; again: () => void }

export function useBefore(hub: string | undefined, changed: string): BeforeRead {
  const [read, setRead] = useState<{ hub: string; before: HubPlanBefore | null; failed: string | null } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (hub === undefined) return
    let here = true
    hubCalls.before(hub).then(before => { if (here) setRead({ hub, before, failed: before ? null : 'Legan couldn’t check your other computers. Try again.' }) },
      (error: unknown) => { if (here) setRead({ hub, before: null, failed: failedText(error, 'Legan couldn’t check your other computers. Try again.') }) })
    return () => { here = false }
  }, [hub, changed, tries])
  const mine = read?.hub === hub ? read : null
  return {
    before: mine?.before ?? null, failed: mine?.failed ?? null,
    again: () => {
      setRead(null)
      setTries(n => n + 1)
    },
  }
}
