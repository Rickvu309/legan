import { useCallback, useEffect, useState } from 'react'
import type { Computer, HubAction, HubRequests } from '../../../../shared/index.ts'
import type { ApiError } from '../../lib/remote/index.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { HUB_ACTIONS, isGoing, isMac, refusedNow, type Refused } from './hubRequests.ts'
import { STAYS_ON_ACTIONS } from './staysOn.ts'

const AGAIN_MS = 1000

export type Asking = {
  answer: HubRequests | null | undefined
  unread: string | null
  pressed: HubAction | null
  refused: Refused | null
  read: () => Promise<void>
  ask: (action: HubAction) => Promise<void>
}

export const waitOf = ({ answer, pressed }: Pick<Asking, 'answer' | 'pressed'>): string | undefined => pressed || answer?.requests.some(isGoing) ? 'Wait until the last press has ended.' : undefined

export function useHubRequests(machine: string, changed: string): Asking {
  const [answer, setAnswer] = useState<HubRequests | null | undefined>(undefined)
  const [unread, setUnread] = useState<string | null>(null)
  const [pressed, setPressed] = useState<HubAction | null>(null)
  const [refused, setRefused] = useState<Refused | null>(null)
  const [turn] = useState(() => ({ now: 0 }))
  const read = useCallback(async () => {
    const mine = ++turn.now
    await hubCalls.asking(machine).then(next => {
      if (mine !== turn.now) return
      setAnswer(next)
      setRefused(now => refusedNow(now, next?.requests ?? []))
      setUnread(null)
    }, (error: unknown) => { if (mine === turn.now) setUnread(failedText(error, 'Legan can’t say now what this hub is doing.')) })
  }, [machine, turn])
  useEffect(() => {
    void read()
    return () => { turn.now++ }
  }, [read, changed, turn])
  const going = answer?.requests.some(isGoing) ?? false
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
      setRefused({ action, text: failedText(error, { ...HUB_ACTIONS, ...STAYS_ON_ACTIONS }[action].failed), waits: (error as Partial<ApiError>).code === 'hub_request_open' })
      void read()
    }
    setPressed(null)
  }
  return { answer, unread, pressed, refused, read, ask }
}

export function useKeepsAwake(computer: Computer | undefined, isOn: boolean): boolean {
  const [answer, setAnswer] = useState<{ asked: string; keeps: boolean } | null>(null)
  const id = computer && isMac(computer.os) && !isOn ? computer.id : null
  const asked = `${id} ${computer?.runnerVersion}`
  useEffect(() => {
    if (id === null) return
    let left = false
    void hubCalls.staysOn(id).then(now => { if (!left) setAnswer({ asked, keeps: now?.changes === true }) }, () => {})
    return () => { left = true }
  }, [id, asked])
  return id !== null && answer?.asked === asked && answer.keeps
}
