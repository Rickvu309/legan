import type { KeyboardEvent } from 'react'
import { composing } from './composing.ts'

export const typesByTouch = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

export function sendsMessage(event: KeyboardEvent, enterSends = true): boolean {
  if (event.key !== 'Enter' || composing(event)) return false
  return event.metaKey || event.ctrlKey || (enterSends && !event.shiftKey && !typesByTouch())
}
