export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const mouse = matchMedia('(hover: hover) and (pointer: fine)')
const easeOut = getComputedStyle(document.documentElement).getPropertyValue('--ease-out')
const active = new Map()

function stop(element) {
  active.get(element)?.cancel()
  active.delete(element)
}

export function play(element, keyframes, duration, delay = 0, easing = easeOut) {
  stop(element)
  if (reducedMotion.matches) return
  const animation = element.animate(keyframes, { duration, delay, easing, fill: 'backwards' })
  active.set(element, animation)
  animation.onfinish = () => {
    if (active.get(element) === animation) active.delete(element)
  }
  return animation
}

export function arrive(element, delay = 0, distance = 12, duration = 320) {
  play(element, [{ opacity: 0, transform: `translateY(${distance}px)` }, { opacity: 1, transform: 'none' }], duration, delay)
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

export function showcase(stage, frames, settle) {
  const live = stage.querySelectorAll('[role="status"], [aria-live]')
  let visible = false
  let hovered = false
  let manual = false
  let next = 0
  let timer
  let deadline = 0

  function enabled() {
    return visible && !manual && !hovered && !document.hidden && !reducedMotion.matches && !stage.matches(':focus-within')
  }

  function advance() {
    if (!enabled()) return update()
    const [action, duration] = frames[next]
    action()
    next = (next + 1) % frames.length
    deadline = performance.now() + duration
    timer = setTimeout(advance, duration)
  }

  function update() {
    if (enabled()) {
      if (timer !== undefined) return
      for (const region of live) region.setAttribute('aria-live', 'off')
      if (!deadline) advance()
      else timer = setTimeout(advance, Math.max(1200, deadline - performance.now()))
    } else if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
      settle?.()
      for (const [element, animation] of active) {
        if (stage.contains(element)) animation.finish()
      }
      for (const region of live) region.setAttribute('aria-live', 'polite')
    }
  }

  function takeOver() {
    manual = true
    observer.disconnect()
    update()
    listeners.abort()
  }

  const observer = new IntersectionObserver(entries => {
    visible = entries.at(-1).isIntersecting
    update()
  }, { rootMargin: '-76px 0px 0px' })
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  const capture = { ...options, capture: true }
  observer.observe(stage)
  document.addEventListener('visibilitychange', update, options)
  reducedMotion.addEventListener('change', update, options)
  stage.addEventListener('pointerenter', event => {
    if (!mouse.matches || event.pointerType !== 'mouse') return
    hovered = true
    update()
  }, options)
  stage.addEventListener('pointerleave', () => {
    hovered = false
    update()
  }, options)
  stage.addEventListener('focusin', update, options)
  stage.addEventListener('focusout', () => queueMicrotask(update), options)
  stage.addEventListener('click', takeOver, capture)
  stage.addEventListener('input', takeOver, capture)
  stage.addEventListener('keydown', event => {
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) takeOver()
  }, capture)
  return takeOver
}

const fields = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) target.classList.toggle('in-view', isIntersecting)
})
document.querySelectorAll('.field').forEach(field => fields.observe(field))

const entrances = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue
    entrances.unobserve(target)
    if (!reducedMotion.matches && !target.matches(':focus-within')) arrive(target, 0, 24, 520)
  }
})
for (const section of document.querySelectorAll('.features h2, .editor, .files, .private__intro, .closing__inner h2')) {
  entrances.observe(section)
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
    if (!surface.hasAttribute('data-mouse')) surface.setAttribute('data-mouse', '')
    move(x, y)
  }

  function clear() {
    if (frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
    bounds = null
    surface.removeAttribute('data-mouse')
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

const preview = document.querySelector('.preview')
track(document.querySelector('.stage--library'), (x, y) => {
  preview.style.transform = `perspective(760px) translateY(-5px) rotateX(${-y * 10}deg) rotateY(${x * 12}deg)`
}, () => { preview.style.transform = '' })

reducedMotion.addEventListener('change', () => {
  if (!reducedMotion.matches) return
  for (const element of active.keys()) stop(element)
})
