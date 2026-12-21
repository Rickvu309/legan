import type { MouseEvent } from 'react'

export const openLink = (path: string, open: ((path: string) => void) | null | undefined) => (e: MouseEvent) => {
  if (!open || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  open(path)
}
