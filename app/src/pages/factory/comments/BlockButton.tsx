import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { IconButton } from '../../../design-system/index.ts'
import { boxesOf, fieldOf, isBox } from './passage.ts'

type BlockButtonProps = { column: () => HTMLElement | null; layer: RefObject<HTMLElement | null>; left: number; roomy: boolean; taken: (middle: number) => boolean; geometry: object; onStart: (id: string) => void }

const LINE = 32

const idOf = (target: EventTarget | null) => {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-block], [data-criterion]') : null
  return el?.dataset['block'] ?? el?.dataset['criterion'] ?? null
}

export function BlockButton({ column, layer, left, roomy, taken, geometry, onStart }: BlockButtonProps) {
  const [hovered, setHovered] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const [place, setPlace] = useState<{ id: string; middle: number; criterion: boolean } | null>(null)
  const near = hovered ?? focused
  useEffect(() => {
    const el = column()
    if (!el) return
    const over = ({ target, pointerType }: PointerEvent) => { if (pointerType !== 'touch' && !layer.current?.contains(target as Node)) setHovered(old => idOf(target) ?? old) }
    const leave = () => setHovered(null)
    const focus = ({ target }: FocusEvent) => { if (!layer.current?.contains(target as Node)) setFocused(idOf(target)) }
    const blur = ({ relatedTarget }: FocusEvent) => { if (!(relatedTarget instanceof Node && el.contains(relatedTarget))) setFocused(null) }
    el.addEventListener('pointerover', over)
    el.addEventListener('pointerleave', leave)
    el.addEventListener('focusin', focus)
    el.addEventListener('focusout', blur)
    setFocused(el.contains(document.activeElement) ? idOf(document.activeElement) : null)
    return () => {
      el.removeEventListener('pointerover', over)
      el.removeEventListener('pointerleave', leave)
      el.removeEventListener('focusin', focus)
      el.removeEventListener('focusout', blur)
    }
  }, [column, layer])
  useLayoutEffect(() => {
    const el = column(), base = layer.current?.getBoundingClientRect()
    const field = el && near ? fieldOf(el, near) : null
    const words = field?.querySelector('textarea')?.value ?? field?.textContent ?? ''
    if (!el || !base || !near || !field || !words.replace(/[\s\u200b]/g, '')) return setPlace(null)
    const box = isBox(field) && !field.querySelector('p.fac-crit-text') ? boxesOf(field)[0] : null
    const range = document.createRange()
    range.selectNodeContents(field)
    const line = box ?? range.getClientRects()[0] ?? field.getBoundingClientRect()
    const middle = Math.round(line.top - base.top + Math.min(line.height, LINE) / 2)
    setPlace(old => old?.id === near && old.middle === middle ? old : { id: near, middle, criterion: !!field.dataset['criterion'] })
  }, [near, geometry, column, layer])
  if (!place || (!roomy && taken(place.middle))) return null
  return (
    <IconButton size="sm" icon="chat" label={place.criterion ? 'Comment on this criterion' : 'Comment on this block'} keys="Mod Alt M" className="cmt-start" side="top"
      style={{ top: place.middle - 12, left: left + (roomy ? taken(place.middle) ? 36 : 8 : 4) }} onClick={() => onStart(place.id)} />
  )
}
