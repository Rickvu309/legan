import { useState } from 'react'
import { reduced } from '../foundations/motion.ts'

let viaKey = false
let movedByKey = false
export const isViaKey = (): boolean => viaKey
export const focusMovedByKey = (): boolean => movedByKey
if (typeof document !== 'undefined') {
  const mark = (key: boolean) => { viaKey = key; document.documentElement.dataset['input'] = key ? 'key' : 'pointer' }
  const NAV_KEYS = ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']
  window.addEventListener('keydown', e => {
    if (!['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) { mark(true); movedByKey = NAV_KEYS.includes(e.key) }
    if (NAV_KEYS.includes(e.key)) document.documentElement.dataset['focus'] = 'key'
  }, true)
  document.addEventListener('pointerdown', () => { mark(false); movedByKey = false; delete document.documentElement.dataset['focus'] }, true)
}
export const useInstant = (): boolean => useState(() => viaKey)[0]
export { reduced }
