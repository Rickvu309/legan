import { useLayoutEffect, useRef } from 'react'

// Portals can be siblings in the DOM even when one control opens another.
// Only the front layer handles Escape. A child may consume it first, e.g. to clear a search.
const layers = []
const top = () => layers.at(-1)
export const hasOpenLayer = () => layers.length > 0

export function returnTarget() {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  const layer = top()
  // A dialog launched from a disappearing menu should return to the menu trigger.
  if (layer && !layer.modal && layer.node.contains(active)) return layer.trigger
  return active === document.body ? null : active
}

function stops(node) {
  return [...node.querySelectorAll('button, input, select, textarea, a[href], [contenteditable=true], [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert], [aria-hidden=true]') &&
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
}

function keydown(event) {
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
  if (controls.includes(current) && current !== (event.shiftKey ? first : last)) return
  if (layer.modal) {
    event.preventDefault()
    const target = (event.shiftKey ? last : first) || layer.node
    target.focus()
  } else {
    // Let the browser continue from the trigger in the user's chosen direction.
    layer.trigger?.focus?.({ preventScroll: true })
    layer.dismiss()
  }
}

export function useLayer(ref, { active = true, modal = false, onDismiss, trigger, initialFocus } = {}) {
  const dismiss = useRef(onDismiss)
  dismiss.current = onDismiss
  const options = useRef()
  options.current = { trigger, initialFocus }

  useLayoutEffect(() => {
    const node = ref.current
    if (!active || !node) return
    const layer = {
      node, modal, trigger: options.current.trigger ?? returnTarget(),
      dismiss: () => dismiss.current?.(),
    }
    if (!layers.length) document.addEventListener('keydown', keydown)
    layers.push(layer)
    if (modal && !node.contains(document.activeElement)) {
      const controls = stops(node)
      const first = options.current.initialFocus?.current ||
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
