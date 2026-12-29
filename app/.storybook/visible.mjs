const FORWARD = ['normal', 'reverse']

const opacityFrames = animation => animation.effect?.getKeyframes?.().filter(frame => frame.opacity !== undefined) ?? []

function fadesIn(el) {
  const top = el.getAnimations().findLast(animation => opacityFrames(animation).length)
  if (top?.playState !== 'running' || top.playbackRate === 0 || top.timeline !== el.ownerDocument.timeline) return false
  const { iterations, direction = 'normal' } = top.effect.getComputedTiming()
  if (iterations !== 1 || !FORWARD.includes(direction)) return false
  const last = opacityFrames(top).at(top.playbackRate < 0 === (direction === 'reverse') ? -1 : 0)
  return Number(last.opacity) > 0
}

function hiddenBy(el, inside) {
  const { display, visibility, opacity } = el.ownerDocument.defaultView.getComputedStyle(el)
  if (display === 'none') return 'display: none'
  if (visibility !== 'visible') return 'visibility: ' + visibility
  if (el.hasAttribute('hidden')) return 'the hidden attribute'
  if (el.matches('details:not([open])') && inside?.localName !== 'summary') return 'closed details'
  return opacity === '0' && !fadesIn(el) ? 'opacity: 0' : null
}

const nameOf = el => el.localName + [...el.classList].map(name => '.' + name).join('')

function whyHidden(element) {
  if (!element.isConnected) return 'it is not in the document'
  for (let el = element, inside = null; el; inside = el, el = el.parentElement) {
    const why = hiddenBy(el, inside)
    if (why) return el === element ? `it has ${why}` : `${nameOf(el)} around it has ${why}`
  }
  return null
}

export function toBeVisible(element) {
  if (!element?.getAnimations || !element.ownerDocument) throw new TypeError('expect(element).toBeVisible() needs an element, and got ' + String(element))
  const why = whyHidden(element)
  return { pass: !why, message: () => why ? `expect(element).toBeVisible()\n\n${nameOf(element)} is not visible: ${why}` : `expect(element).not.toBeVisible()\n\n${nameOf(element)} is visible` }
}
