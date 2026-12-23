import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react'

const SHORTEST = 28

type BarProps = { within: RefObject<HTMLElement | null>; scroller: string; axis: 'x' | 'y' }

export function BoardBar({ within, scroller, axis }: BarProps) {
  const bar = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const across = axis === 'x'
  const find = () => within.current?.querySelector<HTMLElement>(scroller) ?? null
  const read = (el: HTMLElement) => across ? { view: el.clientWidth, all: el.scrollWidth, at: el.scrollLeft, track: bar.current!.clientWidth } : { view: el.clientHeight, all: el.scrollHeight, at: el.scrollTop, track: bar.current!.clientHeight }

  useLayoutEffect(() => {
    const el = find()
    if (!el) return
    let quiet: ReturnType<typeof setTimeout> | undefined
    const draw = () => {
      if (!bar.current || !thumb.current) return
      const { view, all, at, track } = read(el)
      const long = Math.max(SHORTEST, track * view / all)
      bar.current.toggleAttribute('data-needed', all - view > 1)
      const size = `${Math.round(long)}px`
      if (thumb.current.style[across ? 'width' : 'height'] !== size) thumb.current.style[across ? 'width' : 'height'] = size
      thumb.current.style.transform = `translate${axis.toUpperCase()}(${(track - long) * at / Math.max(1, all - view)}px)`
    }
    const scrolled = () => {
      draw()
      bar.current?.setAttribute('data-moving', '')
      clearTimeout(quiet)
      quiet = setTimeout(() => bar.current?.removeAttribute('data-moving'), 700)
    }
    draw()
    el.addEventListener('scroll', scrolled, { passive: true })
    const sizes = new ResizeObserver(draw)
    sizes.observe(el)
    for (const child of el.children) sizes.observe(child)
    return () => {
      clearTimeout(quiet)
      sizes.disconnect()
      el.removeEventListener('scroll', scrolled)
    }
  }, [within, scroller, axis])

  const grab = (event: PointerEvent<HTMLDivElement>) => {
    const el = find()
    if (!el || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const handle = event.currentTarget
    const { view, all, at, track } = read(el)
    const from = across ? event.clientX : event.clientY
    const ratio = (all - view) / Math.max(1, track - (across ? handle.offsetWidth : handle.offsetHeight))
    handle.setPointerCapture(event.pointerId)
    const move = (next: globalThis.PointerEvent) => { el[across ? 'scrollLeft' : 'scrollTop'] = at + ((across ? next.clientX : next.clientY) - from) * ratio }
    const end = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('lostpointercapture', end)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('lostpointercapture', end)
  }
  return <div ref={bar} className={`wob-bar is-${axis}`} aria-hidden="true"><div ref={thumb} className="wob-bar-thumb" onPointerDown={grab} /></div>
}
