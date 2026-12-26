import { useEffect, useRef, useState } from 'react'
import { toast } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { refusalOf } from '../kit/refusal.ts'
import { sendUntilAnswered } from './sender.ts'

export type SendState = 'idle' | 'sending' | 'lost'

type Around = { save?: () => Promise<unknown>; refused?: (error: unknown) => boolean }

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
  const send = async <T extends object>(call: (requestId: string) => Promise<T>, answered: (answer: T) => void, { save, refused }: Around = {}): Promise<void> => {
    if (state !== 'idle') return
    const own = new AbortController()
    stop.current = own
    let lost = false
    setError('')
    setState('sending')
    const onWaiting = (step: 'saving' | 'asking') => {
      lost = step === 'asking'
      setState('lost')
    }
    let answer: T
    try {
      answer = await sendUntilAnswered(call, { newId: () => newRequestId(prefix), signal: own.signal, onWaiting, save })
    } catch (problem) {
      setState('idle')
      if (own.signal.aborted) {
        if (lost) toast('The list shows what happened')
        else if (problem === own.signal.reason) toast('Nothing changed')
        else toast(refusalOf(problem), { tone: 'error' })
      } else if (!refused?.(problem)) setError(refusalOf(problem))
      return
    }
    setState('idle')
    answered(answer)
  }
  return { state, error, send, isOpen: () => open.current }
}
