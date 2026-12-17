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

const entrances = new Map()
const observer = new IntersectionObserver(entries => {
  for (const { target, isIntersecting, intersectionRatio } of entries) {
    if (!isIntersecting || !entrances.has(target)) continue
    const { action, threshold } = entrances.get(target)
    if (intersectionRatio < threshold) continue
    observer.unobserve(target)
    if (!reducedMotion.matches && !target.matches(':focus-within')) action()
    entrances.delete(target)
  }
}, { threshold: [0, .35] })

export function onceVisible(element, action, threshold = .35) {
  entrances.set(element, { action, threshold })
  observer.observe(element)
}

const fields = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) target.classList.toggle('in-view', isIntersecting)
})
document.querySelectorAll('.field').forEach(field => fields.observe(field))

for (const section of document.querySelectorAll('.features h2, .editor, .files, .private__intro, .closing__inner h2')) {
  onceVisible(section, () => arrive(section, 0, 24, 520), 0)
}
document.querySelectorAll('.private__detail > div').forEach((item, index) => {
  onceVisible(item, () => arrive(item, [0, 55, 95][index], 16, 420), 0)
})

const header = document.querySelector('.site-header')
const links = [...header.querySelectorAll('nav a')]
const sections = links.map(link => document.querySelector(link.hash))

function locate() {
  const bounds = sections.map(section => section.getBoundingClientRect())
  const line = innerHeight * .35
  const selected = bounds.findIndex(rect => rect.top <= line && rect.bottom > line)
  header.classList.toggle('raised', bounds[0].top <= header.offsetHeight)
  links.forEach((link, index) => {
    if (index === selected && !link.hasAttribute('aria-current')) link.setAttribute('aria-current', 'location')
    else if (index !== selected && link.hasAttribute('aria-current')) link.removeAttribute('aria-current')
  })
}
locate()
addEventListener('scroll', locate, { passive: true })
addEventListener('resize', locate)

function track(surface, move, reset) {
  function clear() {
    surface.removeAttribute('data-mouse')
    reset()
  }
  surface.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !mouse.matches || reducedMotion.matches) return
    const bounds = surface.getBoundingClientRect()
    const x = (event.clientX - bounds.left) / bounds.width - .5
    const y = (event.clientY - bounds.top) / bounds.height - .5
    if (!surface.hasAttribute('data-mouse')) surface.setAttribute('data-mouse', '')
    move(x, y)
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
  observer.disconnect()
  entrances.clear()
})
