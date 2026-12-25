import { useEffect, useRef, useState } from 'react'
import { toast } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { refusalOf } from '../work-orders/useOrderAction.ts'
import { sendUntilAnswered } from './sender.ts'

export type SendState = 'idle' | 'sending' | 'lost'

export function useKept<T>(now: T, state: SendState): T {
  const kept = useRef(now)
  if (state === 'idle') kept.current = now
  return kept.current
}

export function useSending(prefix: string) {
  const [state, setState] = useState<SendState>('idle')
  const [error, setError] = useState('')
  const stop = useRef<AbortController | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
      stop.current?.abort()
    }
  }, [])
  const send = async <T,>(call: (requestId: string) => Promise<T>, answered: (answer: T) => void, refused?: (error: unknown) => boolean): Promise<void> => {
    if (state !== 'idle') return
    const own = new AbortController()
    stop.current = own
    let lost = false
    setError('')
    setState('sending')
    try {
      const answer = await sendUntilAnswered(call, { newId: () => newRequestId(prefix), signal: own.signal, onLost: () => { lost = true; setState('lost') } })
      setState('idle')
      answered(answer)
    } catch (problem) {
      setState('idle')
      if (own.signal.aborted) {
        if (lost) toast('The list shows what happened')
        else toast(refusalOf(problem), { tone: 'error' })
      } else if (!refused?.(problem)) setError(refusalOf(problem))
    }
  }
  return { state, error, send, isOpen: () => open.current }
}
