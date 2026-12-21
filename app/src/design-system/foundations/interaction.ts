export interface SurfaceClick {
  currentTarget: Element
  target: EventTarget
  defaultPrevented: boolean
}

export function isSurfaceClick({ currentTarget, target, defaultPrevented }: SurfaceClick): boolean {
  return !defaultPrevented && currentTarget.contains(target as Node)
    && !(target as Element).closest('a, button, input, select, textarea, [contenteditable=true], [role=button], [role=link], [role=checkbox]')
}
