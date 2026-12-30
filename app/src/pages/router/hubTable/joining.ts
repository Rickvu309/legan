import { useState } from 'react'
import type { Hub, HubPlan, TailscaleOnComputer } from '../../../../../shared/index.ts'
import type { ApiError } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { failedText, hubCalls } from '../hubCalls.ts'
import { blocksJoining } from '../tailscaleSignIn.ts'
import { refusalText } from '../hubFacts.ts'
import { addTo, isGone } from './planAsking.ts'
import { wayIn } from './planFacts.ts'
import type { Failed } from './tableFacts.ts'

type Press = { join: string | null; over: Hub | undefined }

const without = <T,>(all: Readonly<Record<string, T>>, id: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id))

const hubNow = (id: string): Hub | undefined => getState().hubs?.find(hub => hub.machine === id)

const nameNow = (id: string): string => getState().computers?.find(computer => computer.id === id)?.name ?? 'this computer'

export type Joining = { going: ReadonlySet<string>; failed: Failed; bringIn: (machine: string, toSignIn: () => void) => Promise<void> }

export function useJoining(hub: Hub | undefined, read: (machine: string) => Promise<TailscaleOnComputer | null>, plan?: HubPlan): Joining {
  const [presses, setPresses] = useState<Readonly<Record<string, Press>>>({})
  const [failed, setFailed] = useState<Readonly<Record<string, Failed[string] & { askedAt: string | undefined }>>>({})
  const waits = ([machine, { join, over }]: [string, Press]) => join === null || (over === hub && hub?.callers.find(caller => caller.machine === machine)?.join !== join)
  const bringIn = async (machine: string, toSignIn: () => void) => {
    if (!hub) return
    const at = hub.machine
    setFailed(all => without(all, machine))
    setPresses(all => ({ ...all, [machine]: { join: null, over: hub } }))
    const way = wayIn(plan, machine)
    try {
      if (way === 'add') await addTo(plan!, machine)
      if (blocksJoining(await read(machine), nameNow(machine))) {
        setPresses(all => without(all, machine))
        return toSignIn()
      }
      const planned = !!plan && way !== 'use' && await (way === 'add' ? Promise.resolve() : hubCalls.planAgain(plan.id, machine)).then(() => true, (error: unknown) => {
        if (isGone(error)) return false
        throw error
      })
      if (planned) return setPresses(all => without(all, machine))
      const join = await hubCalls.use(machine, at)
      setPresses(all => ({ ...all, [machine]: { join, over: hubNow(at) } }))
    } catch (error) {
      const old = (error as Partial<ApiError>).code === 'computer_too_old'
      const name = nameNow(machine)
      const text = old ? refusalText({ by: 'caller', reason: 'too_old' }, name, nameNow(at)) : failedText(error, `Legan couldn’t connect ${name} to this hub. Try again.`)
      setPresses(all => without(all, machine))
      setFailed(all => ({ ...all, [machine]: { text, old, askedAt: plan?.askedAt } }))
    }
  }
  const current = Object.fromEntries(Object.entries(failed).filter(([, { askedAt }]) => !plan || askedAt === plan.askedAt))
  return { going: new Set(Object.entries(presses).filter(waits).map(([machine]) => machine)), failed: current, bringIn }
}
