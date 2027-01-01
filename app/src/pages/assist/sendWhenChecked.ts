import { useEffect, useState } from 'react'
import { toast } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import type { EditPreview } from './editChoice.ts'
import { extrasKey } from './keptExtras.ts'
import { filesKey } from './keptUploads.ts'
import { replyDraftKey } from './replies.ts'

const SLOW_MS = 1000
const WAITS = 'Legan is checking which account to use. Your message goes as soon as that is done.'

export function useSendWhenChecked<Args extends unknown[]>(chat: string | undefined, edit: EditPreview | undefined, shown: readonly unknown[], send: (...args: Args) => unknown): (...args: Args) => void {
  const [held, setHeld] = useState<{ content: string; args: Args } | null>(null)
  const box = replyDraftKey(chat ?? '')
  const kept = useStore(s => JSON.stringify([box, extrasKey(box), filesKey(box)].map(key => s.composerDrafts?.[key] ?? '')))
  const content = JSON.stringify([chat, kept, shown])
  const isChecking = !!edit?.isChecking
  const isLeft = held !== null && held.content !== content
  useEffect(() => {
    if (!held) return undefined
    if (isLeft || !isChecking) {
      setHeld(null)
      if (isLeft) return undefined
      if (edit?.asksAgain && !edit.problem) toast(edit.asksAgain, { replaceKey: 'edit-checking' })
      else send(...held.args)
      return undefined
    }
    const timer = setTimeout(() => toast(WAITS, { replaceKey: 'edit-checking' }), SLOW_MS)
    return () => clearTimeout(timer)
  }, [held, isLeft, isChecking]) // eslint-disable-line react-hooks/exhaustive-deps
  return (...args) => {
    if (isChecking) setHeld({ content, args })
    else send(...args)
  }
}
