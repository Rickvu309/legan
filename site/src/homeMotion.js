const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const mouse = matchMedia('(hover: hover) and (pointer: fine)')
const easeOut = getComputedStyle(document.documentElement).getPropertyValue('--ease-out')
const active = new Map()

function stop(element) {
  active.get(element)?.cancel()
  active.delete(element)
}

function play(element, keyframes, duration, delay = 0, easing = easeOut) {
  stop(element)
  if (reducedMotion.matches) return
  const animation = element.animate(keyframes, { duration, delay, easing, fill: 'backwards' })
  active.set(element, animation)
  animation.onfinish = () => {
    if (active.get(element) === animation) active.delete(element)
  }
  return animation
}

export function crossfade(previous, next, direction = 1) {
  if (previous === next) return
  next.inert = false
  if (reducedMotion.matches) return
  previous.inert = true
  const outgoing = play(previous, [
    { opacity: 1, transform: 'none' },
    { opacity: 0, transform: `translateX(${-direction * 8}px)` },
  ], 135)
  outgoing.addEventListener('finish', () => { previous.inert = false })
  play(next, [{ opacity: 0, transform: `translateX(${direction * 14}px)` }, { opacity: 1, transform: 'none' }], 260, 45)
}

const header = document.querySelector('.site-header')
const links = [...header.querySelectorAll('nav a[href^="#"]')]
const sections = links.map(link => document.querySelector(link.hash))
const clearBounds = []
let headerHeight = header.offsetHeight
let locateFrame = 0
let measureHeader = false

function invalidateBounds() {
  for (const resetBounds of clearBounds) resetBounds()
}

function locate() {
  locateFrame = 0
  if (measureHeader) {
    headerHeight = header.offsetHeight
    measureHeader = false
  }
  const bounds = sections.map(section => section.getBoundingClientRect())
  const line = innerHeight * .35
  const selected = bounds.findIndex(rect => rect.top <= line && rect.bottom > line)
  header.classList.toggle('raised', bounds[0].top <= headerHeight)
  links.forEach((link, index) => {
    if (index === selected && !link.hasAttribute('aria-current')) link.setAttribute('aria-current', 'location')
    else if (index !== selected && link.hasAttribute('aria-current')) link.removeAttribute('aria-current')
  })
}

function scheduleLocate() {
  if (locateFrame) return
  locateFrame = requestAnimationFrame(locate)
}

locate()
addEventListener('scroll', () => {
  invalidateBounds()
  scheduleLocate()
}, { passive: true })
addEventListener('resize', () => {
  measureHeader = true
  invalidateBounds()
  scheduleLocate()
}, { passive: true })

function track(surface, move, reset) {
  let bounds = null
  let frame = 0
  let pointerX = 0
  let pointerY = 0

  clearBounds.push(() => { bounds = null })

  function apply() {
    frame = 0
    if (!mouse.matches || reducedMotion.matches) return
    if (!bounds) bounds = surface.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const x = (pointerX - bounds.left) / bounds.width - .5
    const y = (pointerY - bounds.top) / bounds.height - .5
    move(x, y)
  }

  function clear() {
    if (frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
    bounds = null
    reset()
  }

  surface.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse' || !mouse.matches || reducedMotion.matches) return
    bounds = surface.getBoundingClientRect()
  })
  surface.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !mouse.matches || reducedMotion.matches) return
    pointerX = event.clientX
    pointerY = event.clientY
    if (!frame) frame = requestAnimationFrame(apply)
  })
  surface.addEventListener('pointerleave', clear)
  surface.addEventListener('pointercancel', clear)
  reducedMotion.addEventListener('change', clear)
  mouse.addEventListener('change', clear)
}

const grove = document.querySelector('.grove')
const glint = document.querySelector('.glint')
track(document.querySelector('.field--hero'), (x, y) => {
  grove.style.transform = `translate(${-x * 2.6}%, ${-y * 2.5}%)`
  glint.style.transform = `rotate(${x * 106 - y * 12}deg)`
}, () => {
  grove.style.transform = ''
  glint.style.transform = ''
})

for (const button of document.querySelectorAll('.button--light')) {
  const disc = button.querySelector('.button__disc')
  track(button, (x, y) => {
    disc.style.transform = `translate(${1 + x * 6}px, ${y * 9}px) scale(1.055)`
  }, () => { disc.style.transform = '' })
}

reducedMotion.addEventListener('change', () => {
  if (!reducedMotion.matches) return
  for (const element of active.keys()) stop(element)
})
