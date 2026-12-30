import { useCallback, useEffect, useState } from 'react'
import type { HubAction, HubRequests } from '../../../../shared/index.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { HUB_ACTIONS, isGoing } from './hubRequests.ts'

const AGAIN_MS = 1000

export type Asking = {
  answer: HubRequests | null | undefined
  unread: string | null
  pressed: HubAction | null
  refused: string | null
  read: () => Promise<void>
  ask: (action: HubAction) => Promise<void>
}

export function useHubRequests(machine: string, changed: string): Asking {
  const [answer, setAnswer] = useState<HubRequests | null | undefined>(undefined)
  const [unread, setUnread] = useState<string | null>(null)
  const [pressed, setPressed] = useState<HubAction | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [turn] = useState(() => ({ now: 0 }))
  const read = useCallback(async () => {
    const mine = ++turn.now
    await hubCalls.asking(machine).then(next => {
      if (mine !== turn.now) return
      setAnswer(next)
      setUnread(null)
    }, (error: unknown) => { if (mine === turn.now) setUnread(failedText(error, 'Legan can’t say now what this hub is doing.')) })
  }, [machine, turn])
  useEffect(() => {
    void read()
    return () => { turn.now++ }
  }, [read, changed, turn])
  const going = isGoing(answer?.requests[0])
  useEffect(() => {
    const look = () => { if (!document.hidden) void read() }
    const timer = going ? setInterval(look, AGAIN_MS) : undefined
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [read, going])
  const ask = async (action: HubAction) => {
    setRefused(null)
    setPressed(action)
    try {
      const request = await hubCalls.ask(machine, action)
      turn.now++
      setAnswer(now => ({ not: now?.not ?? null, requests: [request, ...(now?.requests ?? []).filter(one => one.action !== action)] }))
    } catch (error) {
      setRefused(failedText(error, HUB_ACTIONS[action].failed))
      void read()
    }
    setPressed(null)
  }
  return { answer, unread, pressed, refused, read, ask }
}
