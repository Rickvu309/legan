import { useEffect, useState } from 'react'
import { hubCalls } from './hubCalls.ts'

export function useMayHaveHub(asks: boolean): boolean | null {
  const [open, setOpen] = useState<boolean | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!asks) return
    let here = true
    const again = () => setTries(n => n + 1)
    hubCalls.open().then(answer => { if (here) setOpen(answer) }, () => { if (here) window.addEventListener('online', again, { once: true }) })
    return () => {
      here = false
      window.removeEventListener('online', again)
    }
  }, [asks, tries])
  return open
}
