import { useState } from 'react'

/* Input modality: layers opened from the keyboard appear without animation, and the focus ring shows only for Tab and arrows */

let viaKey = false
// true when the last input was a key (not Shift, Cmd, Ctrl or Alt); a pointer press resets it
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
// read once when a layer mounts: opened from the keyboard means no entrance animation
export const useInstant = () => useState(() => viaKey)[0]
export const EASE_OUT = 'cubic-bezier(.23, 1, .32, 1)'
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
