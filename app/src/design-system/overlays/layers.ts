import { useLayoutEffect, useRef, type RefObject } from 'react'

export type FocusTarget = Element & { focus?: (options?: FocusOptions) => void }

export interface LayerOptions {
  active?: boolean
  modal?: boolean
  onDismiss?: () => void
  trigger?: FocusTarget | null
  initialFocus?: RefObject<HTMLElement | null>
}

interface Layer {
  node: HTMLElement
  modal: boolean
  trigger: FocusTarget | null
  dismiss: () => void
}

interface LayerRefs {
  trigger: FocusTarget | null | undefined
  initialFocus: RefObject<HTMLElement | null> | undefined
}

const layers: Layer[] = []
const top = () => layers.at(-1)
export const hasOpenLayer = (): boolean => layers.length > 0

export function returnTarget(): FocusTarget | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  const layer = top()
  if (layer && !layer.modal && layer.node.contains(active)) return layer.trigger
  return active === document.body ? null : active
}

export function returnToastFocus(trigger: FocusTarget | null) {
  const previous = document.activeElement
  const layer = top()
  if (layer?.modal && !layer.node.contains(trigger)) layer.node.focus({ preventScroll: true })
  else if (trigger?.isConnected) trigger.focus?.({ preventScroll: true })
  if (previous instanceof HTMLElement && document.activeElement === previous) previous.blur()
}

export function stops(node: HTMLElement): HTMLElement[] {
  return [...node.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [contenteditable=true], [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert], [aria-hidden=true]') &&
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
}

function keydown(event: KeyboardEvent) {
  const layer = top()
  if (!layer || event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    layer.dismiss()
    return
  }
  if (event.key !== 'Tab') return

  const controls = stops(layer.node)
  const first = controls[0], last = controls.at(-1)
  const current = document.activeElement
  if (controls.includes(current as HTMLElement) && current !== (event.shiftKey ? first : last)) return
  if (layer.modal) {
    event.preventDefault()
    const toasts = document.querySelector<HTMLElement>('.toasts')
    const cycle = toasts ? [...controls, ...stops(toasts)] : controls
    const index = cycle.indexOf(current as HTMLElement)
    const target = event.shiftKey ? cycle.at(index > 0 ? index - 1 : -1) : cycle[index + 1] ?? first
    const destination = target ?? layer.node
    destination.focus()
  } else {
    layer.trigger?.focus?.({ preventScroll: true })
    layer.dismiss()
  }
}

export function useLayer(ref: RefObject<HTMLElement | null>, { active = true, modal = false, onDismiss, trigger, initialFocus }: LayerOptions = {}): void {
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  const options = useRef<LayerRefs>(undefined)
  options.current = { trigger, initialFocus }

  useLayoutEffect(() => {
    const node = ref.current
    if (!active || !node) return
    const layer: Layer = {
      node, modal, trigger: options.current!.trigger ?? returnTarget(),
      dismiss: () => dismiss.current?.(),
    }
    if (!layers.length) document.addEventListener('keydown', keydown)
    layers.push(layer)
    if (modal && !node.contains(document.activeElement)) {
      const controls = stops(node)
      const first = options.current!.initialFocus?.current ||
        controls.find(el => !el.closest('.dialog-head, .shsheet-head')) || controls[0] || node
      first.focus({ preventScroll: true })
    }
    return () => {
      const restore = top() === layer && (node.contains(document.activeElement) || document.activeElement === document.body)
      layers.splice(layers.indexOf(layer), 1)
      if (!layers.length) document.removeEventListener('keydown', keydown)
      if (restore && layer.trigger?.isConnected) layer.trigger.focus?.({ preventScroll: true })
    }
  }, [ref, active, modal])
}
