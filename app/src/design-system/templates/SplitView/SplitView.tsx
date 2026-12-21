import { useEffect, useId, useLayoutEffect, useRef, useState, type AnimationEvent, type HTMLAttributes, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { clampSize, sizeFromKey, useStoredSize } from '../../hooks/useStoredSize.ts'
import { DURATION, EASE, reduced } from '../../foundations/motion.ts'
import '../../layout/Sidebar/Sidebar.css'
import './SplitView.css'

const ANIMATED = new Set(['split', 'expanded'])
const slotWidth = (width: number) => `calc(${width}px + var(--panel-gutter))`
const scrolled = (el: Element): Array<[Element, number]> => [el, ...el.querySelectorAll('*')].filter(node => node.scrollTop > 0).map(node => [node, node.scrollTop])

export interface SplitPaneState {
  narrow: boolean
  expanded: boolean
}

export interface SplitViewProps extends HTMLAttributes<HTMLDivElement> {
  id: string
  children?: ReactNode
  pane?: ReactNode | ((state: SplitPaneState) => ReactNode)
  expanded?: boolean
  label?: string
  initial?: number
  minMain?: number
  minPane?: number
  narrowBelow?: number
  className?: string
}

type SplitMode = 'single' | 'narrow' | 'expanded' | 'split'

interface SplitBox {
  width: number
  gap: number
}

interface SplitDrag {
  x: number
  from: number
  to: number
}

interface SplitFrom {
  pane: DOMRect
  main: DOMRect
  shown: boolean
  held: Array<[HTMLElement, number, Array<[Element, number]>]>
}

interface SplitMotion {
  mode: SplitMode
  from: SplitFrom | null
}

export function SplitView(props: SplitViewProps) {
  return <Split key={props.id} {...props} />
}

function Split({
  id, children, pane, expanded = false, label = 'pane', initial = 570, minMain = 420, minPane = 420, narrowBelow = 804, className = '', ...props
}: SplitViewProps) {
  const root = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const drag = useRef<SplitDrag | null>(null)
  const mainId = useId()
  const [box, setBox] = useState<SplitBox | null>(null)
  const [dragging, setDragging] = useState(false)

  useLayoutEffect(() => {
    const node = root.current!
    const gap = parseFloat(getComputedStyle(node).getPropertyValue('--panel-gutter')) || 0
    const measure = () => setBox(prev => prev?.width === node.clientWidth ? prev : { width: node.clientWidth, gap })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const room = box ? box.width - 2 * box.gap : Infinity
  const fits = room - minPane >= minMain
  const max = fits ? room - minPane : minMain
  const [stored, commit] = useStoredSize('legan.split.' + id, { initial, min: minMain, max })
  const width = fits ? clampSize(stored, minMain, max) : Math.max(0, Math.round(room / 2))
  const low = fits ? minMain : width
  const high = fits ? max : width

  const open = !!pane
  const narrow = !!box && box.width < narrowBelow
  const mode: SplitMode = !open ? 'single' : narrow ? 'narrow' : expanded ? 'expanded' : 'split'
  const mainHidden = mode === 'narrow' || mode === 'expanded'

  const measure = (): SplitFrom | null => paneRef.current && main.current
    ? {
        pane: paneRef.current.getBoundingClientRect(),
        main: main.current.getBoundingClientRect(),
        shown: !main.current.hasAttribute('inert'),
        held: [...paneRef.current.querySelectorAll<HTMLElement>('[data-split-hold]')].map((el): [HTMLElement, number, Array<[Element, number]>] => [el, el.offsetWidth, scrolled(el)]),
      }
    : null
  const [motion, setMotion] = useState<SplitMotion>({ mode, from: null })
  if (motion.mode !== mode) {
    const animate = ANIMATED.has(motion.mode) && ANIMATED.has(mode) && !reduced()
    setMotion({ mode, from: animate ? measure() : null })
  }
  const settle = () => setMotion(current => ({ ...current, from: null }))
  useLayoutEffect(() => {
    const pane = paneRef.current
    if (!motion.from) return undefined
    if (!pane || !main.current) {
      settle()
      return undefined
    }
    const { pane: from, main: was, shown, held } = motion.from
    const to = pane.getBoundingClientRect()
    const shift = to.left - from.left
    if (Math.abs(shift) < 1) {
      settle()
      return undefined
    }
    const box = root.current!.getBoundingClientRect()
    const left = Math.min(from.left, to.left)
    const radius = getComputedStyle(pane.firstElementChild ?? pane).borderTopLeftRadius
    const span = { duration: DURATION.medium, easing: EASE.out }
    const cover = shift > 0 ? { position: 'absolute', top: '0px', bottom: '0px', right: box.right - to.right + 'px', width: to.right - left + 'px' } : {}
    const edge = (x: number) => ({ ...cover, zIndex: 1, clipPath: `inset(0 0 0 ${x}px round ${radius})` })
    const moves = [pane.animate([edge(from.left - left), edge(to.left - left)], span)]
    if (shown && mainHidden) {
      const stay = { position: 'absolute', top: '0px', bottom: '0px', left: was.left - box.left + 'px', width: was.width + 'px', visibility: 'visible' }
      moves.push(main.current!.animate([{ ...stay, opacity: 1 }, { ...stay, opacity: 0 }], span))
    }
    if (!shown && !mainHidden) moves.push(main.current!.animate([{ opacity: 0 }, { opacity: 1 }], span))
    for (const [el, width, scrolls] of held) {
      if (!pane.contains(el)) continue
      const keep = width - Math.max(0, from.width - to.width) + 'px'
      const hold = { minWidth: keep, maxWidth: keep, marginLeft: 'auto' }
      moves.push(el.animate([hold, hold], { duration: DURATION.medium }))
      for (const [node, top] of scrolls) node.scrollTop = top
      if (shift < 0) moves.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.fast, delay: DURATION.medium, easing: EASE.out }))
    }
    let live = true
    const done = () => { if (live) settle() }
    Promise.all(moves.map(move => move.finished)).then(done, done)
    return () => {
      live = false
      for (const move of moves) move.cancel()
    }
  }, [motion]) // eslint-disable-line react-hooks/exhaustive-deps
  const glide = () => { if (!reduced()) setMotion(current => ({ ...current, from: measure() })) }
  const moving = !!motion.from

  const drawn = useRef<ReactNode>(null)
  if (open) drawn.current = typeof pane === 'function' ? pane({ narrow, expanded: mode === 'expanded' }) : pane
  const [wasOpen, setWasOpen] = useState(open)
  const [leaving, setLeaving] = useState<{ width: number } | null>(null)
  if (wasOpen !== open) {
    setWasOpen(open)
    setLeaving(!open && !reduced() && paneRef.current ? { width: paneRef.current.offsetWidth } : null)
  }
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(null), DURATION.shift)
    return () => clearTimeout(timer)
  }, [leaving])
  const left = (e: AnimationEvent<HTMLDivElement>) => { if (e.target === e.currentTarget && leaving) setLeaving(null) }

  useLayoutEffect(() => {
    if (mainHidden && main.current?.contains(document.activeElement)) paneRef.current?.focus({ preventScroll: true })
  }, [mainHidden])

  const place = (next: number) => {
    main.current!.style.width = slotWidth(next)
    inner.current!.style.width = slotWidth(next)
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, from: width, to: width }
    setDragging(true)
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const handle = e.currentTarget
    handle.style.setProperty('--y', e.clientY - handle.getBoundingClientRect().top + 'px')
    const d = drag.current
    if (!d) return
    const raw = d.from + e.clientX - d.x
    const next = clampSize(raw, low, high)
    handle.classList.toggle('off', Math.abs(raw - next) > 4)
    if (next === d.to) return
    d.to = next
    place(next)
    handle.setAttribute('aria-valuenow', String(next))
  }
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    e?.currentTarget?.classList.remove('off')
    setDragging(false)
    if (d.to !== d.from) commit(d.to)
  }
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = sizeFromKey(e, width, { min: low, max: high })
    if (next == null || !fits) return
    e.preventDefault()
    commit(next)
  }

  const sized = mode === 'single' ? undefined : { width: mainHidden ? 0 : slotWidth(width) }
  return (
    <div {...props} ref={root} className={'split' + (className ? ' ' + className : '')} data-mode={mode}
      data-moving={moving || undefined}>
      <div ref={main} id={mainId} className="split-main" style={sized} inert={mainHidden || undefined} aria-hidden={mainHidden || undefined}>
        <div ref={inner} className="split-main-inner" style={mode === 'single' ? undefined : { width: mode === 'narrow' ? box!.width : slotWidth(width) }}>{children}</div>
      </div>
      {mode === 'split' && (
        <div className={'side-resize split-resize' + (dragging ? ' dragging' : '')} role="separator" aria-orientation="vertical"
          aria-label={'Resize ' + label} aria-controls={mainId} aria-valuenow={width} aria-valuemin={low} aria-valuemax={high} tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
          onDoubleClick={() => { glide(); commit(initial) }} onKeyDown={key} />
      )}
      {(open || leaving) && (
        <div ref={paneRef} className="split-pane" tabIndex={-1} data-leaving={leaving ? '' : undefined} inert={leaving ? true : undefined}
          style={leaving ? { width: leaving.width } : undefined} onAnimationEnd={left}>
          {drawn.current}
        </div>
      )}
    </div>
  )
}
