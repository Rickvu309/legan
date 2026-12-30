import { useState } from 'react'
import type { Hub, HubPlan, TailscaleOnComputer } from '../../../../../shared/index.ts'
import type { ApiError } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { failedText, hubCalls } from '../hubCalls.ts'
import { blocksJoining } from '../tailscaleSignIn.ts'
import { isCaller, refusalText } from '../hubFacts.ts'
import { hideEnd } from '../planNow.ts'
import { addTo, askAgain, isGone, leaveOut } from './planAsking.ts'
import { failuresNow, isLeftOut, wayIn, type Failure } from './planFacts.ts'
import type { Failed } from './tableFacts.ts'

type Press = { join: string | null; over: Hub | undefined }

const without = <T,>(all: Readonly<Record<string, T>>, id: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id))

const hubNow = (id: string): Hub | undefined => getState().hubs?.find(hub => hub.machine === id)

const nameNow = (id: string): string => getState().computers?.find(computer => computer.id === id)?.name ?? 'this computer'

const usesAnother = (machine: string, hub: string): boolean => {
  const { hubs, hubUses } = getState()
  return !!hubUses?.some(use => use.machine === machine) || !!hubs?.some(one => one.machine !== hub && isCaller(one, machine))
}

export const isRead = (state: TailscaleOnComputer | null | undefined): boolean => !!state?.tailscale && state.tailscale !== 'unreadable'

export type Joining = { going: ReadonlySet<string>; failed: Failed; asked: ReadonlySet<string>; bringIn: (machine: string, toSignIn: () => void) => Promise<void>; leave: (machine: string) => Promise<string | null> }

export function useJoining(hub: Hub | undefined, read: (machine: string) => Promise<TailscaleOnComputer | null>, plan?: HubPlan): Joining {
  const [presses, setPresses] = useState<Readonly<Record<string, Press>>>({})
  const [failed, setFailed] = useState<Readonly<Record<string, Failure>>>({})
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set())
  const waits = ([machine, { join, over }]: [string, Press]) => join === null || (over === hub && hub?.callers.find(caller => caller.machine === machine)?.join !== join)
  const start = (machine: string) => {
    hideEnd()
    setFailed(all => without(all, machine))
    setAsked(all => new Set([...all].filter(one => one !== machine)))
  }
  const bringIn = async (machine: string, toSignIn: () => void) => {
    if (!hub) return
    const at = hub.machine
    const left = isLeftOut(hub, plan, machine)
    const done = () => setPresses(all => without(all, machine))
    start(machine)
    setPresses(all => ({ ...all, [machine]: { join: null, over: hub } }))
    const way = wayIn(plan, machine, usesAnother(machine, at))
    try {
      const added = way === 'add' ? await addTo(plan!, machine) : null
      if (added === 'gone') return done()
      const state = await read(machine)
      if (blocksJoining(state, nameNow(machine))) {
        done()
        return toSignIn()
      }
      const planned = added === 'added' || (way === 'again' && await askAgain(plan!.id, machine).then(() => true, (error: unknown) => {
        if (isGone(error)) return false
        throw error
      }))
      if (planned) {
        if (!isRead(state)) setAsked(all => new Set([...all, machine]))
        return done()
      }
      const join = await hubCalls.use(machine, at)
      setPresses(all => ({ ...all, [machine]: { join, over: hubNow(at) } }))
    } catch (error) {
      const old = (error as Partial<ApiError>).code === 'computer_too_old'
      const name = nameNow(machine)
      const text = old ? refusalText({ by: 'caller', reason: 'too_old' }, name, nameNow(at)) : failedText(error, `Legan couldn’t connect ${name} to this hub. Try again.`)
      done()
      setFailed(all => ({ ...all, [machine]: { text, old, left } }))
    }
  }
  const leave = (machine: string) => {
    start(machine)
    return leaveOut(plan!, machine)
  }
  const now = failuresNow(failed, machine => isLeftOut(hub, plan, machine))
  return { going: new Set(Object.entries(presses).filter(waits).map(([machine]) => machine)), failed: now, asked, bringIn, leave }
}
