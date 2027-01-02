import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Badge, Button, Icon, useDesignSystem } from '../../../design-system/index.ts'
import type { Week } from './onWeek.ts'
import { pictureBox, type Shape, type Slab as Place, type Spot } from './tableLayout.ts'

const PICTURES = import.meta.glob<string>('./pictures/*.webp', { eager: true, query: '?url', import: 'default' })

export const px = (value: number): string => `${Math.round(value * 10) / 10}px`

export const at = ({ x, y }: Pick<Spot, 'x' | 'y'>): CSSProperties => ({ transform: `translate(${px(x)}, ${px(y)})` })

export const around = (width: number, height: number, up: number): CSSProperties => ({ width: px(width), height: px(height), left: px(-width / 2), top: px(-up) })

function Picture({ name, shown }: { name: string; shown: boolean }) {
  const [loaded, setLoaded] = useState(false)
  const ready = (img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0) setLoaded(true)
  }
  return <img ref={ready} src={PICTURES[`./pictures/${name}.webp`]} alt="" decoding="async" draggable={false} data-shown={(shown && loaded) || undefined} onLoad={() => setLoaded(true)} />
}

export function Sprite({ shape, k, on = true }: { shape: Shape | 'tile'; k: number; on?: boolean }) {
  const { theme = 'light' } = useDesignSystem()
  const { size, left, top } = pictureBox(shape, k)
  const [seen, setSeen] = useState({ on, off: !on })
  if (!seen[on ? 'on' : 'off']) setSeen({ on: true, off: true })
  const name = `${shape}-${theme}`
  return (
    <span className="hubt-sprite" style={{ width: px(size), height: px(size), left: px(left), top: px(top) }} aria-hidden="true">
      {seen.on && <Picture key={`${name}-on`} name={`${name}-on`} shown={on} />}
      {seen.off && shape !== 'tile' && <Picture key={`${name}-off`} name={`${name}-off`} shown={!on} />}
    </span>
  )
}

export function Slab({ place: { left, right, top, bottom } }: { place: Place; width: number; height: number }) {
  return <div className="hubt-slab" aria-hidden="true" style={{ left: px(left), top: px(top), width: px(right - left), height: px(bottom - top) }} />
}

export function Outline({ place: { left, right, top, bottom } }: { place: Place }) {
  return <div className="hubt-outline" aria-hidden="true" style={{ left: px(left), top: px(top), width: px(right - left), height: px(bottom - top) }} />
}

export const Caption = ({ x, y, icon, children }: { x: number; y: number; icon: string; children: ReactNode }) => (
  <div className="hubt-caption" style={at({ x, y })}><Icon name={icon} size={13} />{children}</div>
)

export const Dot = ({ tone, children }: { tone: 'neutral' | 'review' | 'pending' | 'error'; children: ReactNode }) => <span className="hubt-dot"><Badge dot tone={tone} /><span>{children}</span></span>

export function Meter({ left }: { left: number }) {
  return <span className="hubt-meter" data-low={left < 15 || undefined} aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(0, Math.min(100, left)) / 100})` }} /></span>
}

export const WeekStrip = ({ week: { boxes, dayEnds } }: { week: Week }) => (
  <span className="hubt-week" aria-hidden="true">
    {boxes.map((on, i) => <i key={i} data-on={on || undefined} data-unknown={on === null || undefined} data-day={dayEnds[i] || undefined} />)}
  </span>
)

export function Intro({ title, follows, still, wide, width, children }: { title: string; follows?: string | null; still?: boolean; wide?: boolean; width?: number; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (!still && document.activeElement === document.body) ref.current?.focus({ preventScroll: true }) }, [title, follows, still])
  return (
    <div className="hubt-intro" data-wide={wide || undefined} style={width === undefined ? undefined : { maxWidth: px(width) }}>
      <h1 ref={ref} tabIndex={-1}>{title}</h1>
      {children}
    </div>
  )
}

export function MoreComputers({ count, spot, drop, label, onOpen }: { count: number; spot: Spot; drop: number; label: number; onOpen: () => void }) {
  return (
    <div className="hubt-thing" style={at(spot)}>
      <Button kind="ghost" className="hubt-more" style={around(104 * spot.k, 72 * spot.k, 44 * spot.k)} aria-label={`Show ${count} more computer${count === 1 ? '' : 's'}`} onClick={onOpen}>+{count}</Button>
      <div className="hubt-under" style={{ top: px(drop), maxWidth: px(label) }} aria-hidden="true"><b>{count} more</b></div>
    </div>
  )
}
