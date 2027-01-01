import { useState } from 'react'
import { reduced } from '../foundations/motion.ts'

let viaKey = false
let pointerType = ''
let movedByKey = false
export const isViaKey = (): boolean => viaKey
export const isViaTouch = (): boolean => !isViaKey() && (pointerType === 'touch' || (pointerType !== 'mouse' && matchMedia('(pointer: coarse)').matches))
export const focusMovedByKey = (): boolean => movedByKey
if (typeof document !== 'undefined') {
  const mark = (key: boolean) => { viaKey = key; document.documentElement.dataset['input'] = key ? 'key' : 'pointer' }
  const NAV_KEYS = ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']
  const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))
  const movesInList = (e: KeyboardEvent) => /^[jk]$/i.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && !isTyping(e.target)
  window.addEventListener('keydown', e => {
    const moves = NAV_KEYS.includes(e.key) || movesInList(e)
    if (!['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) { mark(true); movedByKey = moves }
    if (moves) document.documentElement.dataset['focus'] = 'key'
  }, true)
  document.addEventListener('focusin', () => {
    if (viaKey) document.documentElement.dataset['focus'] = 'key'
  }, true)
  document.addEventListener('pointerdown', e => {
    pointerType = e.pointerType
    mark(false)
    movedByKey = false
    delete document.documentElement.dataset['focus']
  }, true)
}
export const useInstant = (): boolean => useState(() => viaKey)[0]
export { reduced }
