import { useEffect, useRef, useState, type RefObject } from 'react'
import { readSelection, type Picked } from './passage.ts'

export type Pick = { picked: Picked | null; clear: () => void }

export function usePicked(column: () => HTMLElement | null, layer: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>, enabled: boolean): Pick {
  const [picked, setPicked] = useState<Picked | null>(null)
  const shown = useRef(picked)
  shown.current = picked
  useEffect(() => {
    const el = column()
    if (!el || !enabled) return
    let held = false
    const inBar = () => !!bar.current?.contains(document.activeElement)
    const read = () => {
      if (held || inBar()) return
      const next = readSelection(el)
      if (next || shown.current) setPicked(next)
    }
    const down = ({ target }: PointerEvent) => {
      if (target instanceof Node && layer.current?.contains(target)) return
      held = true
      setPicked(null)
    }
    const up = () => {
      if (!held) return
      held = false
      requestAnimationFrame(read)
    }
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !shown.current) return
      const { key: name, shiftKey } = event
      const first = bar.current?.querySelector('button')
      if (inBar() && (name === 'Escape' || (name === 'Tab' && shiftKey && document.activeElement === first))) {
        event.preventDefault()
        event.stopPropagation()
        giveBack(shown.current.range)
      } else if (!inBar() && !(event.target as Element).closest('[contenteditable=plaintext-only]') && name === 'Tab' && !shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        first?.focus()
      }
    }
    const left = () => requestAnimationFrame(read)
    document.addEventListener('selectionchange', read)
    window.addEventListener('resize', read)
    el.addEventListener('pointerdown', down)
    el.addEventListener('focusout', left)
    el.addEventListener('keydown', key, true)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    return () => {
      document.removeEventListener('selectionchange', read)
      window.removeEventListener('resize', read)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('focusout', left)
      el.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
      setPicked(null)
    }
  }, [enabled, column, layer, bar])
  return { picked, clear: () => setPicked(null) }
}

export function giveBack(range: Range | null, field?: HTMLElement | null): void {
  const from = range?.startContainer
  const editable = (from instanceof HTMLElement ? from : from?.parentElement)?.closest<HTMLElement>('[contenteditable=true]')
  ;(editable ?? field)?.focus({ preventScroll: true })
  if (!range || !from?.isConnected) return
  const selection = getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}
