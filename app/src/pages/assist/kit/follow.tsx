import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, reduced } from '../../../design-system/index.ts'
import './icons.ts'
import './thread.css'

type Scroll = { follow: () => void; show: () => void; fitRoom: () => void; offsetOf: (node: HTMLElement) => number; gap: () => number }

type FollowModel = { live: boolean; stick: boolean; mode: 'end' | 'top'; anchor: HTMLElement | null; room: number; base: number; gliding: boolean; scroll: Scroll | null }

const AT_END = 4
const ANCHOR_GAP = 12
const UP_KEYS = new Set(['PageUp', 'Home', 'ArrowUp'])
const parentOf = (node: HTMLElement) => node.offsetParent as HTMLElement | null

export function useFollow(arrivals: readonly unknown[] = [], live = true) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const ref = useCallback((node: HTMLElement | null) => setEl(node), [])
  const model = useRef<FollowModel>({ live, stick: true, mode: 'end', anchor: null, room: 0, base: 0, gliding: false, scroll: null })
  model.current.live = live
  const [pill, setPill] = useState({ away: false, fresh: false })
  const mounted = useRef(false)

  useLayoutEffect(() => {
    if (!el) return
    const m = model.current
    m.base = parseFloat(getComputedStyle(el).paddingBottom) || 0
    const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight
    const chain = (node: HTMLElement | null, stop: HTMLElement | null) => {
      let y = 0
      for (let n = node; n && n !== stop; n = parentOf(n)) y += n.offsetTop
      return y
    }
    const offsetOf = (node: HTMLElement) => {
      let n: HTMLElement | null = node
      let y = 0
      while (n && n !== el && el.contains(n)) { y += n.offsetTop; n = parentOf(n) }
      return n === el ? y : y - chain(el, n) - el.clientTop
    }
    const show = () => {
      const away = gap() > AT_END && (!m.stick || m.mode === 'top')
      if (away) el.dataset['away'] = ''
      else delete el.dataset['away']
      setPill(p => p.away === away && (away || !p.fresh) ? p : { away, fresh: away && p.fresh })
    }
    const fitRoom = () => {
      if (!m.anchor?.isConnected) { m.anchor = null; m.room = 0 }
      else {
        const content = el.scrollHeight - m.room
        m.room = Math.max(0, Math.ceil(offsetOf(m.anchor) - ANCHOR_GAP + el.clientHeight - content))
      }
      el.style.paddingBottom = m.room ? m.base + m.room + 'px' : ''
    }
    const topTarget = () => {
      const anchor = m.anchor!
      const after: HTMLElement[] = []
      for (let n = anchor.nextElementSibling; n; n = n.nextElementSibling) after.push(n as HTMLElement)
      const newest = after.length > 1 ? after.at(-1)! : anchor
      return Math.max(offsetOf(anchor), offsetOf(newest)) - ANCHOR_GAP
    }
    const follow = () => {
      fitRoom()
      if (m.live && !m.gliding && !m.stick && gap() <= AT_END) m.stick = true
      if (m.stick && !m.gliding) {
        if (m.mode === 'top' && m.anchor) {
          const target = Math.min(el.scrollHeight - el.clientHeight, topTarget())
          if (target > el.scrollTop) el.scrollTop = target
        } else el.scrollTop = el.scrollHeight
      }
      show()
    }
    const letGo = () => {
      if (el.scrollHeight - el.clientHeight <= AT_END) return
      m.stick = false
      m.gliding = false
      show()
    }
    const onWheel = (e: WheelEvent) => { if (e.deltaY < 0) letGo() }
    const onKey = (e: KeyboardEvent) => { if (UP_KEYS.has(e.key)) letGo() }
    const onPointer = (e: PointerEvent) => { if (e.target === el && e.offsetX >= el.clientWidth) letGo() }
    const onScroll = () => {
      if (m.live && !m.gliding && !m.stick && gap() <= AT_END) m.stick = true
      show()
    }
    m.scroll = { follow, show, fitRoom, offsetOf, gap }
    el.scrollTop = el.scrollHeight
    const observer = new ResizeObserver(follow)
    observer.observe(el, { box: 'border-box' })
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchmove', letGo, { passive: true })
    el.addEventListener('keydown', onKey)
    el.addEventListener('pointerdown', onPointer)
    mounted.current = true
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchmove', letGo)
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('pointerdown', onPointer)
      el.style.paddingBottom = ''
      m.scroll = null
      mounted.current = false
    }
  }, [el])

  useLayoutEffect(() => {
    const m = model.current
    if (!mounted.current || !m.scroll) return
    if (m.scroll.gap() > AT_END && (!m.stick || m.mode === 'top')) setPill({ away: true, fresh: true })
  }, arrivals) // eslint-disable-line react-hooks/exhaustive-deps

  const toEnd = useCallback(() => {
    const m = model.current
    if (!el || !m.scroll) return
    m.stick = true
    m.mode = 'end'
    m.anchor = null
    m.scroll.fitRoom()
    setPill({ away: false, fresh: false })
    const end = () => el.scrollHeight - el.clientHeight
    if (reduced()) { el.scrollTop = end(); return }
    if (end() - el.scrollTop > 2 * el.clientHeight) el.scrollTop = end() - 2 * el.clientHeight
    m.gliding = true
    const done = () => {
      el.removeEventListener('scrollend', done)
      clearTimeout(late)
      if (!m.gliding) return
      m.gliding = false
      if (m.stick) el.scrollTop = el.scrollHeight
      m.scroll?.show()
    }
    const late = setTimeout(done, 1000)
    el.addEventListener('scrollend', done)
    el.scrollTo({ top: end(), behavior: 'smooth' })
  }, [el])

  const anchor = useCallback((node: HTMLElement | null) => {
    const m = model.current
    if (!el || !node || !m.scroll) return
    m.stick = true
    m.mode = 'top'
    m.gliding = false
    const top = m.scroll.offsetOf(node) - el.scrollTop
    const inView = top >= 0 && top + node.offsetHeight <= el.clientHeight
    m.anchor = node
    if (inView) { m.room = 0; el.style.paddingBottom = ''; m.scroll.show(); return }
    m.scroll.fitRoom()
    el.scrollTop = m.scroll.offsetOf(node) - ANCHOR_GAP
    m.scroll.show()
  }, [el])

  const letGo = useCallback(() => {
    model.current.stick = false
    model.current.gliding = false
  }, [])

  const keepPlace = useCallback((change: () => void) => {
    const top = el?.getBoundingClientRect().top ?? 0
    const line = [...(el?.firstElementChild?.children ?? [])].find(node => node.matches('.as-msg') && node.getBoundingClientRect().bottom > top)
    const before = line?.getBoundingClientRect().top
    flushSync(change)
    if (el && line?.isConnected && before !== undefined) el.scrollTop += line.getBoundingClientRect().top - before
  }, [el])

  return { ref, away: pill.away, fresh: pill.fresh, toEnd, anchor, letGo, keepPlace }
}

export function LatestPill({ follow, label = 'Latest' }: { follow: Pick<ReturnType<typeof useFollow>, 'away' | 'fresh' | 'toEnd'>; label?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const go = () => {
    const focused = box.current?.contains(document.activeElement)
    follow.toEnd()
    if (focused) box.current?.parentElement?.querySelector('textarea')?.focus({ preventScroll: true })
  }
  return (
    <div ref={box} className="as-latest" data-show={follow.away || undefined} inert={!follow.away || undefined}>
      <Button icon="asDown" onClick={go}>{follow.fresh ? 'New reply' : label}</Button>
    </div>
  )
}
