import { useEffect, useState, useSyncExternalStore } from 'react'
import type { HubHours, OnTimes, TailscaleSignInEnd } from '../../../../../shared/index.ts'
import { hubCalls } from '../hubCalls.ts'

const ASK_AGAIN_MS = 5 * 60_000
const LOOK_AGAIN_MS = 30_000
const WAIT_FOR_WEEKS_MS = 2000

const isShown = (): boolean => typeof document === 'undefined' || document.visibilityState === 'visible'

function onShown(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

export const useShown = (): boolean => useSyncExternalStore(onShown, isShown, () => false)

function useEvery(ms: number, act: () => void) {
  const shown = useShown()
  const [run] = useState(() => ({ act }))
  useEffect(() => { run.act = act })
  const [first] = useState(() => ({ shown }))
  useEffect(() => {
    if (!shown) {
      first.shown = false
      return
    }
    if (!first.shown) run.act()
    first.shown = true
    const timer = setInterval(() => run.act(), ms)
    return () => clearInterval(timer)
  }, [shown, ms, run, first])
}

export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEvery(LOOK_AGAIN_MS, () => setNow(new Date()))
  return now
}

export type Asked<T> = { answer: T | null; busy: boolean; failed: boolean; again: () => void }

function useAsked<T>(read: (id: string) => Promise<T | null>, id: string, changes: string): Asked<T> {
  const [asks, setAsks] = useState(0)
  const [got, setGot] = useState<{ answer: T | null; busy: boolean; failed: boolean }>({ answer: null, busy: true, failed: false })
  const again = () => setAsks(n => n + 1)
  useEvery(ASK_AGAIN_MS, again)
  useEffect(() => {
    let here = true
    read(id).then(
      answer => { if (here) setGot({ answer, busy: false, failed: false }) },
      () => { if (here) setGot(({ answer }) => ({ answer, busy: false, failed: true })) },
    )
    return () => { here = false }
  }, [read, id, changes, asks])
  return { ...got, again }
}

const onTimes = (id: string): Promise<OnTimes | null> => hubCalls.onTimes(id)
const hours = (id: string): Promise<HubHours | null> => hubCalls.hours(id)
const signIn = (id: string): Promise<TailscaleSignInEnd | null> => hubCalls.signInEnd(id)

export const useOnTimes = (id: string, changes: string): Asked<OnTimes> => useAsked(onTimes, id, changes)
export const useHours = (id: string, changes: string): Asked<HubHours> => useAsked(hours, id, changes)
export const useSignInEnd = (id: string, changes: string): Asked<TailscaleSignInEnd> => useAsked(signIn, id, changes)

export function useWeeks(ids: readonly string[]): Readonly<Record<string, OnTimes>> | null {
  const [weeks, setWeeks] = useState<Readonly<Record<string, OnTimes>> | null>(null)
  const all = ids.join(' ')
  useEffect(() => {
    let here = true
    const found: Record<string, OnTimes> = {}
    const show = () => { if (here) setWeeks({ ...found }) }
    const asked = all.split(' ').filter(Boolean).map(id => hubCalls.onTimes(id).then(times => { if (times) found[id] = times }, () => {}))
    const timer = setTimeout(show, WAIT_FOR_WEEKS_MS)
    void Promise.all(asked).then(() => {
      clearTimeout(timer)
      show()
    })
    return () => {
      here = false
      clearTimeout(timer)
    }
  }, [all])
  return weeks
}
