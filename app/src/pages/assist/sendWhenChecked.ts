import { useEffect, useState } from 'react'
import { toast } from '../../design-system/index.ts'
import type { EditPreview } from './editChoice.ts'

const SLOW_MS = 1000
const WAITS = 'Legan is checking which account to use. Your message goes as soon as that is done.'

export function useSendWhenChecked<Args extends unknown[]>(edit: EditPreview | undefined, written: string, send: (...args: Args) => unknown): (...args: Args) => void {
  const [held, setHeld] = useState<{ written: string; args: Args } | null>(null)
  const isChecking = !!edit?.isChecking
  const isLeft = held !== null && held.written !== written
  useEffect(() => {
    if (!held) return undefined
    if (isLeft || !isChecking) {
      setHeld(null)
      if (!isLeft) send(...held.args)
      return undefined
    }
    const timer = setTimeout(() => toast(WAITS, { replaceKey: 'edit-checking' }), SLOW_MS)
    return () => clearTimeout(timer)
  }, [held, isLeft, isChecking]) // eslint-disable-line react-hooks/exhaustive-deps
  return (...args) => {
    if (isChecking) setHeld({ written, args })
    else send(...args)
  }
}
