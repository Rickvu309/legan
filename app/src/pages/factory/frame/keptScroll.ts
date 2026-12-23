import { useLayoutEffect, useRef } from 'react'

type Place = { top: number; left: number }

const FRAMES = 60
const SETTLED = 12
const kept = new Map<string, Map<string, Place>>()

const page = () => document.querySelector('main.panel')
const nameOf = (box: Element) => {
  const name = box.classList[0] ?? box.tagName
  return `${name} ${[...page()?.getElementsByClassName(name) ?? []].indexOf(box)}`
}

export function useKeptScroll(place: string, enabled = true) {
  const known = useRef(new WeakSet<Element>())
  useLayoutEffect(() => {
    const wanted = new Map(enabled ? kept.get(place) : null)
    const save = ({ target: box }: Event) => {
      if (!(box instanceof HTMLElement) || !page()?.contains(box)) return
      const name = nameOf(box)
      if (wanted.has(name)) return
      known.current.add(box)
      const places = kept.get(place) ?? new Map<string, Place>()
      kept.set(place, places.set(name, { top: box.scrollTop, left: box.scrollLeft }))
    }
    const held = new Map<string, number>()
    let frames = 0
    let frame = 0
    const restore = () => {
      for (const [name, { top, left }] of wanted) {
        const split = name.lastIndexOf(' ')
        const box = page()?.getElementsByClassName(name.slice(0, split))[Number(name.slice(split + 1))]
        if (!box) continue
        if (known.current.has(box)) { wanted.delete(name); continue }
        if (box.scrollHeight - box.clientHeight < top) continue
        const still = Math.abs(box.scrollTop - top) < 1 && Math.abs(box.scrollLeft - left) < 1
        if (!still) box.scrollTo({ top, left, behavior: 'instant' })
        held.set(name, still ? (held.get(name) ?? 0) + 1 : 0)
        if (held.get(name)! < SETTLED) continue
        known.current.add(box)
        wanted.delete(name)
      }
      frames++
      if (wanted.size && frames < FRAMES) frame = requestAnimationFrame(restore)
      else wanted.clear()
    }
    const stop = () => { cancelAnimationFrame(frame); wanted.clear() }
    restore()
    document.addEventListener('scroll', save, true)
    window.addEventListener('wheel', stop, { passive: true, capture: true })
    window.addEventListener('pointerdown', stop, true)
    window.addEventListener('keydown', stop, true)
    return () => {
      stop()
      document.removeEventListener('scroll', save, true)
      window.removeEventListener('wheel', stop, true)
      window.removeEventListener('pointerdown', stop, true)
      window.removeEventListener('keydown', stop, true)
    }
  }, [place, enabled])
}
