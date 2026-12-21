import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDelayedPending } from './design-system/index.ts'
import { useSaveState } from './lib/remote/index.ts'
import './OfflineLine.css'

export const OFFLINE_GRACE_MS = 3000
export const OFFLINE_TEXT = 'Offline. Changes will save when you reconnect.'
export const BACK_ONLINE_TEXT = 'Back online.'
const BACK_ONLINE_FOR_MS = 4000

export function OfflineLine({ grace = OFFLINE_GRACE_MS }: { grace?: number }) {
  const { online } = useSaveState()
  const shown = useDelayedPending(!online, { delay: grace, minDuration: 1000 })
  const [back, setBack] = useState(false)
  const wasShown = useRef(false)
  useLayoutEffect(() => {
    if (!shown) return
    const root = document.documentElement
    root.dataset['offline'] = ''
    return () => { delete root.dataset['offline'] }
  }, [shown])
  useEffect(() => {
    if (shown) {
      wasShown.current = true
      setBack(false)
      return
    }
    if (!wasShown.current) return
    wasShown.current = false
    setBack(true)
    const timer = setTimeout(() => setBack(false), BACK_ONLINE_FOR_MS)
    return () => clearTimeout(timer)
  }, [shown])
  return (
    <>
      <div className="offline-line type-caption" aria-hidden="true"><span className="offline-line-text">{OFFLINE_TEXT}</span></div>
      {createPortal(<div className="sr-only offline-status" role="status" data-offline-status="">{shown ? OFFLINE_TEXT : back ? BACK_ONLINE_TEXT : ''}</div>, document.body)}
    </>
  )
}
