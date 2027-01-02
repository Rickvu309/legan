import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { PageShot, PageShots } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { samePlace } from './samePlace.ts'
import type { Shelf } from './shelf.ts'

export type Spot = { y: number; shot: PageShot | null; split: number }

const STEP = 2
const BIG_STEP = 10
const MEANT = 4
const ROOM_FOR_LABEL = 14

export function Picture({ shot, alt, stock }: { shot: Pick<PageShot, 'file' | 'width' | 'height'>; alt: string; stock: Shelf }) {
  const [url, setUrl] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let here = true
    stock.load(shot.file).then(found => { if (here) setUrl(found) }, () => { if (here) setLost(true) })
    return () => { here = false }
  }, [shot.file, stock, tries])
  const again = () => {
    setLost(false)
    setTries(tries + 1)
  }
  return (
    <div className="fac-pic-shot" style={{ aspectRatio: `${shot.width} / ${shot.height}` }} data-ready={!!url || undefined}>
      {url && <img src={url} alt={alt} draggable={false} decoding="sync" />}
      {lost && <p className="fac-pic-lost">This picture couldn’t be loaded. <Button size="sm" onPointerDown={event => event.stopPropagation()} onClick={again}>Try again</Button></p>}
    </div>
  )
}

export function Compare({ shots: { before, after }, name, spot, stock, shown, large = false }: { shots: PageShots; name: string; spot: RefObject<Spot>; stock: Shelf; shown: boolean; large?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const reveal = useRef<HTMLDivElement>(null)
  const hold = useRef<HTMLDivElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const divider = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; left: number; width: number; on: boolean } | null>(null)
  const placed = useRef(0)
  const both = !!before && !!after
  const shot = after ?? before

  const split = useCallback((to: number) => {
    const at = Math.min(100, Math.max(0, to))
    spot.current.split = at
    if (!reveal.current || !hold.current || !rail.current || !divider.current || !canvas.current) return
    reveal.current.style.transform = `translateX(${at}%)`
    hold.current.style.transform = `translateX(${-at}%)`
    rail.current.style.transform = `translateX(${at}%)`
    divider.current.setAttribute('aria-valuenow', String(Math.round(at)))
    divider.current.setAttribute('aria-valuetext', `${Math.round(at)}% before, ${100 - Math.round(at)}% after`)
    canvas.current.dataset['side'] = at < ROOM_FOR_LABEL ? 'after' : at > 100 - ROOM_FOR_LABEL ? 'before' : 'both'
  }, [spot])

  useLayoutEffect(() => {
    const column = scroller.current
    if (!shown || !column || !shot) return
    const { y, shot: from, split: at } = spot.current
    column.scrollTop = samePlace(y, from ?? shot, shot) * column.clientWidth / shot.width
    placed.current = column.scrollTop
    if (both) split(at)
  }, [shown, shot, both, split, spot])

  if (!shot) return null

  const scrolled = () => {
    const column = scroller.current
    if (!shown || !column || Math.abs(column.scrollTop - placed.current) < 1) return
    placed.current = column.scrollTop
    Object.assign(spot.current, { y: column.scrollTop * shot.width / column.clientWidth, shot })
  }
  const follow = (x: number) => { if (drag.current) split((x - drag.current.left) / drag.current.width * 100) }
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (!both || event.button !== 0 || !event.isPrimary) return
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const touch = event.pointerType === 'touch'
    drag.current = { x: event.clientX, left, width, on: !touch }
    if (touch) return
    event.currentTarget.setPointerCapture(event.pointerId)
    follow(event.clientX)
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const now = drag.current
    if (!now || !event.isPrimary) return
    if (!now.on) {
      if (Math.abs(event.clientX - now.x) < MEANT) return
      now.on = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    follow(event.clientX)
  }
  const up = () => { drag.current = null }
  const key = (event: KeyboardEvent) => {
    if (!both || event.metaKey || event.ctrlKey || event.altKey) return
    const step = event.shiftKey ? BIG_STEP : STEP
    const onDivider = event.target === divider.current
    const to = event.key === 'ArrowLeft' ? spot.current.split - step : event.key === 'ArrowRight' ? spot.current.split + step : onDivider && event.key === 'Home' ? 0 : onDivider && event.key === 'End' ? 100 : null
    if (to === null) return
    event.preventDefault()
    event.stopPropagation()
    split(to)
  }

  return (
    <div className="fac-pic-frame" data-large={large || undefined} onKeyDown={key}>
      <div ref={scroller} className="fac-pic-scroll" style={{ maxWidth: shot.width }} tabIndex={0} role="region" aria-label={`Picture of ${name}`} onScroll={scrolled}>
        <div ref={canvas} className="fac-pic-canvas" data-both={both || undefined} style={{ aspectRatio: `${shot.width} / ${Math.max(before?.height ?? 0, after?.height ?? 0)}` }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          {before && <Picture key={before.file} shot={before} alt={`${name} before`} stock={stock} />}
          {after && <div ref={reveal} className="fac-pic-reveal"><div ref={hold} className="fac-pic-hold"><Picture key={after.file} shot={after} alt={`${name} after`} stock={stock} /></div></div>}
          {both && (
            <div className="fac-pic-over">
              <span className="fac-pic-label is-before" aria-hidden="true">Before</span>
              <span className="fac-pic-label is-after" aria-hidden="true">After</span>
              <div ref={rail} className="fac-pic-rail">
                <div ref={divider} className="fac-pic-divider" role="slider" tabIndex={0} aria-label="Before and after" aria-valuemin={0} aria-valuemax={100} aria-valuenow={50} aria-orientation="horizontal"><span /></div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
