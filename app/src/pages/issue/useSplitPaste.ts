import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react'
import { toast } from '../../design-system/index.ts'
import { linesToSplit, unsplit } from './splitLines.ts'

export function useSplitPaste(subs: string[], setSubs: (subs: string[]) => void, focus: (index: number) => void) {
  const pasted = useRef<string[]>([])
  const latest = useRef(subs)
  latest.current = subs
  const [offer, setOffer] = useState<{ index: number; subs: string[]; lines: string[] } | null>(null)
  const [version, setVersion] = useState(0)
  const [toasts] = useState(() => new Set<() => void>())
  useEffect(() => () => { for (const dismiss of toasts) dismiss() }, [toasts])
  const show = (next: string[], at: number) => {
    setVersion(n => n + 1)
    setSubs(next)
    setTimeout(() => focus(at), 0)
  }
  const offered = offer?.subs === subs ? offer : null
  return {
    version,
    offered,
    paste: (index: number, e: ClipboardEvent<HTMLInputElement>) => { pasted.current = subs[index] ? [] : linesToSplit(e.clipboardData.getData('text/plain')) },
    change: (index: number, e: ChangeEvent<HTMLInputElement>) => {
      const next = subs.with(index, e.target.value)
      const lines = pasted.current
      pasted.current = []
      setOffer(lines.length && (e.nativeEvent as InputEvent).inputType === 'insertFromPaste' ? { index, subs: next, lines } : null)
      setSubs(next)
    },
    split: () => {
      if (!offered) return
      const { index, lines } = offered
      const title = subs[index]!, above = subs.slice(0, index)
      show(subs.toSpliced(index, 1, ...lines), index + lines.length - 1)
      const dismiss = toast(`Split into ${lines.length} sub-issues`, { action: 'Undo', onAction: () => {
        const back = unsplit(latest.current, lines, title, above)
        show(back.subs, back.at)
      } })
      if (dismiss) toasts.add(dismiss)
    },
  }
}
