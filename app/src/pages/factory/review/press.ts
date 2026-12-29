import { useEffect, useRef, useState } from 'react'
import { ApiError, newRequestId } from '../../../lib/remote/index.ts'

export const REVIEW_UNREACHABLE = 'Your review wasn’t saved, because Legan can’t be reached. Your text is kept here. Try again.'

export type Press = {
  busy: boolean
  problem: string | null
  clear: () => void
  press: <T>(send: (requestId: string) => Promise<T>, done?: (result: T) => void, failed?: (code: string | null) => void) => Promise<void>
}

export function usePress(unreachable: string): Press {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const request = useRef<string | null>(null)
  const working = useRef(false)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  return {
    busy,
    problem,
    clear() {
      request.current = null
      setProblem(null)
    },
    async press(send, done, failed) {
      if (working.current) return
      working.current = true
      setBusy(true)
      setProblem(null)
      request.current ??= newRequestId()
      try {
        const result = await send(request.current)
        request.current = null
        done?.(result)
      } catch (error) {
        const network = error instanceof ApiError && error.network
        if (!network) request.current = null
        if (here.current) failed?.(error instanceof ApiError ? error.code : null)
        if (here.current) setProblem(network ? unreachable : error instanceof ApiError ? error.message : 'That didn’t work. Try again.')
      } finally {
        working.current = false
        if (here.current) setBusy(false)
      }
    },
  }
}
