import { useEffect, useState } from 'react'
import { failedText, hubCalls } from './hubCalls.ts'
import { useIsJoined } from './mine.ts'

export type MayHave = { open: boolean | null; failed: string | null; again: () => void }

export function useMayHaveHub(needed: boolean): MayHave {
  const joined = useIsJoined()
  const asks = needed && !joined
  const [{ open, failed }, setGot] = useState<Pick<MayHave, 'open' | 'failed'>>({ open: null, failed: null })
  const [tries, setTries] = useState(0)
  const again = () => setTries(n => n + 1)
  useEffect(() => {
    if (!asks) return
    let here = true
    const retry = () => setTries(n => n + 1)
    hubCalls.open().then(answer => { if (here) setGot({ open: answer, failed: null }) }, (error: unknown) => {
      if (!here) return
      setGot(got => ({ ...got, failed: failedText(error, 'Legan couldn’t check whether this workspace can have a hub. Try again.') }))
      window.addEventListener('online', retry, { once: true })
    })
    return () => {
      here = false
      window.removeEventListener('online', retry)
    }
  }, [asks, tries])
  return { open: joined ? false : open, failed, again }
}
