import { useState } from 'react'
import { reduced } from '../foundations/motion.js'

let viaKey = false
export const isViaKey = () => viaKey
if (typeof document !== 'undefined') {
  const mark = key => { viaKey = key; document.documentElement.dataset.input = key ? 'key' : 'pointer' }
  const NAV_KEYS = ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']
  document.addEventListener('keydown', e => {
    if (!['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) mark(true)
    if (NAV_KEYS.includes(e.key)) document.documentElement.dataset.focus = 'key'
  }, true)
  document.addEventListener('pointerdown', () => { mark(false); delete document.documentElement.dataset.focus }, true)
}
export const useInstant = () => useState(() => viaKey)[0]
export { reduced }
