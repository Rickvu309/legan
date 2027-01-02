import { DURATION, EASE, reduced } from '../../../design-system/index.ts'

export type Point = { x: number; y: number }

const WIDEST = 320
const EDGE = 8

const px = ({ x, y }: Point): string => `translate3d(${x}px, ${y}px, 0)`

export type Ghost = {
  el: HTMLElement
  to: (at: Point) => void
  note: (words: string | null) => void
  land: (target: DOMRect | null, done: () => void) => void
  remove: () => void
}

function box(name: string): HTMLElement {
  const el = document.createElement('div')
  el.className = name
  el.setAttribute('aria-hidden', 'true')
  return el
}

export function makeGhost(source: HTMLElement, from: DOMRect): Ghost {
  const el = box('wob-ghost')
  const face = source.cloneNode(true) as HTMLElement
  face.classList.add('wob-ghost-face')
  for (const name of ['left', 'top', 'width']) face.style.removeProperty(name)
  for (const part of face.querySelectorAll('[id]')) part.removeAttribute('id')
  const note = box('wob-ghost-note')
  note.hidden = true
  el.append(face, note)
  el.style.width = `${Math.min(from.width, WIDEST)}px`
  let at: Point = { x: from.left, y: from.top }
  let flight: Animation | null = null
  let said = { words: '', width: 0 }
  el.style.transform = px(at)
  document.body.append(el)
  const height = el.offsetHeight
  const width = el.offsetWidth
  const remove = () => {
    flight?.cancel()
    el.remove()
  }
  return {
    el,
    remove,
    to: next => {
      at = { x: Math.min(next.x, innerWidth - width - EDGE), y: next.y }
      el.style.transform = px(at)
      el.toggleAttribute('data-note-up', at.y + height + 72 > innerHeight)
    },
    note: words => {
      note.hidden = !words
      if (!words) return
      if (said.words !== words) {
        note.textContent = words
        said = { words, width: note.offsetWidth }
      }
      note.style.translate = `${Math.min(0, innerWidth - EDGE - said.width - at.x)}px`
    },
    land: (target, done) => {
      note.hidden = true
      el.dataset['landing'] = ''
      const end = () => {
        remove()
        done()
      }
      if (reduced()) return end()
      const rest = target && { x: target.left, y: target.top }
      const frames = rest ? [{ transform: px(at) }, { transform: px(rest) }] : [{ opacity: 1 }, { opacity: 0 }]
      flight = el.animate(frames, { duration: rest ? DURATION.shift : DURATION.fast, easing: rest ? EASE.drawer : EASE.out, fill: 'forwards' })
      flight.onfinish = end
    },
  }
}

export type Landing = { left: number; top: number; width: number; height: number }

export type Outline = { show: (at: Landing | null) => void; remove: () => void }

export function makeOutline(): Outline {
  const el = box('wob-landing')
  el.hidden = true
  document.body.append(el)
  return {
    remove: () => el.remove(),
    show: at => {
      el.hidden = !at
      if (!at) return
      el.style.width = `${at.width}px`
      el.style.height = `${at.height}px`
      el.style.transform = px({ x: at.left, y: at.top })
    },
  }
}

export type Line = { show: (at: { left: number; top: number; width: number } | null) => void; remove: () => void }

export function makeLine(): Line {
  const el = box('wob-dropline')
  el.hidden = true
  document.body.append(el)
  return {
    remove: () => el.remove(),
    show: at => {
      el.hidden = !at
      if (!at) return
      el.style.width = `${at.width}px`
      el.style.transform = px({ x: at.left, y: at.top - 1 })
    },
  }
}

export function swallowClick(): void {
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('click', stop, true)
  setTimeout(() => window.removeEventListener('click', stop, true))
}
