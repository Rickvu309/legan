import { useCallback, useEffect, useRef, useState } from 'react'
import { useTimePassed } from '../../lib/timePassed/useTimePassed.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { isSignInPage } from './tailscaleSignIn.ts'

export const openTailscale = { page: (address: string): void => { window.open(address, '_blank', 'noopener,noreferrer') } }

export function useLink(machine: string, asked: string | null, read: () => Promise<void>) {
  const link = useRef<string | null>(null)
  const [ends, setEnds] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  const now = useTimePassed([ends])
  const over = ends !== null && now.getTime() >= Date.parse(ends)
  const forget = useCallback(() => {
    link.current = null
    setEnds(null)
  }, [])
  useEffect(() => {
    if (asked === null) return
    let here = true
    const start = Date.now()
    hubCalls.link(machine).then(got => {
      if (!here) return
      if (!isSignInPage(got.link)) return setFailed('This link isn’t for Tailscale’s own sign-in page, so Legan doesn’t open it.')
      link.current = got.link
      setEnds(new Date(start + got.livesMs).toISOString())
    }, (error: unknown) => {
      if (!here) return
      setFailed(failedText(error, 'Legan couldn’t get the link. Try again.'))
      void read()
    })
    return () => {
      here = false
      forget()
      setFailed(null)
    }
  }, [machine, asked, tries, read, forget])
  useEffect(() => {
    if (!over) return
    forget()
    void read()
  }, [over, forget, read])
  const open = () => {
    if (!link.current || ends === null) return
    if (Date.now() < Date.parse(ends)) return openTailscale.page(link.current)
    forget()
    void read()
  }
  return { ready: ends !== null && !over, failed, again: () => setTries(n => n + 1), open }
}
