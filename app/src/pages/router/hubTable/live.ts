import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { HubHours, OnTimes, StaysOn } from '../../../../../shared/index.ts'
import { hubCalls } from '../hubCalls.ts'
import { askSoon, nowOf, type StaysOnNow } from '../staysOn.ts'
import type { HubView } from '../hubFacts.ts'

const ASK_AGAIN_MS = 5 * 60_000
const LOOK_AGAIN_MS = 30_000
const WAIT_FOR_ALL_MS = 2000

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
  const again = useCallback(() => setAsks(n => n + 1), [])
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
const staysOn = (id: string): Promise<StaysOn | null> => hubCalls.staysOn(id)

export const useOnTimes = (id: string, changes: string): Asked<OnTimes> => useAsked(onTimes, id, changes)
export const useHours = (id: string, changes: string): Asked<HubHours> => useAsked(hours, id, changes)

export function useStaysOn(id: string, state: HubView['state'], changes: string): Asked<StaysOnNow> {
  const { answer, ...asked } = useAsked(staysOn, id, changes)
  return { ...asked, answer: answer && nowOf(answer, state) }
}

export function useSoon(again: () => void, waits: boolean) {
  const shown = useShown()
  useEffect(() => waits && shown ? askSoon(again) : undefined, [again, waits, shown])
}

type Each<T> = Readonly<Record<string, T>>

function useEach<T>(read: (id: string) => Promise<T | null>, ids: readonly string[], changes: string): Each<T> | null {
  const [asks, setAsks] = useState(0)
  const [answers, setAnswers] = useState<Each<T> | null>(null)
  const all = ids.join(' ')
  useEvery(ASK_AGAIN_MS, () => setAsks(n => n + 1))
  useEffect(() => {
    let here = true
    const found: Record<string, T> = {}
    const timer = setTimeout(() => { if (here) setAnswers(before => before ?? { ...found }) }, WAIT_FOR_ALL_MS)
    void Promise.all(all.split(' ').filter(Boolean).map(id => read(id).then(answer => { if (answer) found[id] = answer }, () => {}))).then(() => {
      clearTimeout(timer)
      if (here) setAnswers(found)
    })
    return () => {
      here = false
      clearTimeout(timer)
    }
  }, [read, all, changes, asks])
  return answers
}

export const useWeeks = (ids: readonly string[], changes: string): Each<OnTimes> | null => useEach(onTimes, ids, changes)
export const useEachStaysOn = (ids: readonly string[], changes: string): Each<StaysOn> | null => useEach(staysOn, ids, changes)
