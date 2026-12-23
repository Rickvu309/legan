import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, IconButton, reduced } from '../../../design-system/index.ts'
import { addPhase, phaseState, spanText } from '../phases/phases.ts'
import type { OrderGroup } from './arrange.ts'
import { useCards } from './dragCards.ts'
import { RoadmapControls } from './RoadmapControls.tsx'
import { RoadmapHead, RoadmapRow, type Side } from './RoadmapRow.tsx'
import { isLate, layRows, phaseOf, ROW, type Road, type RoadItem } from './roadmapRows.ts'
import { BAR_INSET, dayNumber, isDated, monthsIn, scaleOf, spanOf, ticksIn } from './roadmapScale.ts'
import type { OrdersViewProps } from './view.ts'

const NAMES = 298
const PAGE = 852
const HEAD = 64
const NEAR = 600
const STEP = 200
const SCROLL = { x: '.wor-scroll', y: '.wor-scroll' }

type Seen = { top: number; bottom: number; left: number; right: number; sides: string; hidden: string }

const SIDES: Record<string, Side> = { b: 'before', a: 'after', i: null }

export function RoadmapTimeline({ project, facts, view, set, openId, onOpen, onAdd, groups, room }: OrdersViewProps & { groups: OrderGroup[]; room: number }) {
  const root = useRef<HTMLDivElement>(null)
  const [split, setSplit] = useState(true)
  const [zoom, setZoom] = useState(1)
  const names = split ? Math.round(Math.min(460, Math.max(240, NAMES + (room - PAGE) * .36))) : 0
  const { closed } = view
  const dated = useMemo(() => groups.filter(phaseOf), [groups])
  const loose = useMemo(() => groups.filter(group => !phaseOf(group)), [groups])
  const scale = useMemo(() => scaleOf(facts.phases.filter(isDated), facts.today, zoom, room - names), [facts.phases, facts.today, zoom, room, names])
  const main = useMemo(() => layRows(dated, closed), [dated, closed])
  const tray = useMemo(() => layRows(loose, closed), [loose, closed])
  const waiting = loose.reduce((sum, group) => sum + group.rows.length, 0)
  const spans = useMemo(() => new Map(dated.map(group => {
    const { left, width } = spanOf(phaseOf(group)!, scale)
    return [group.id, { left: names + left + BAR_INSET, width: Math.max(8, width - BAR_INSET * 2) }]
  })), [dated, scale, names])

  const zoneAt = (x: number, zone: string, home: string) => {
    const box = scroller().getBoundingClientRect()
    if (zone !== home || x < box.left + names) return null
    const at = x - box.left + scroller().scrollLeft
    const over = (id: string) => { const span = spans.get(id); return !!span && at >= span.left && at < span.left + span.width }
    return over(home) ? null : dated.find(group => over(group.id))?.id ?? null
  }
  const landsAt = (zone: string, line: number | null, y: number) => {
    const span = spans.get(zone)
    const part = root.current!.querySelector(`.wor-part[data-drop="${CSS.escape(zone)}"]`)?.getBoundingClientRect()
    if (!span || !part) return null
    const box = scroller().getBoundingClientRect()
    const free = part.bottom - ROW / 2
    const middle = line === null || line > part.bottom - ROW ? free : line
    const seen = middle > box.top + HEAD && middle < box.bottom - ROW
    const left = Math.max(box.left + names, box.left + span.left - scroller().scrollLeft)
    const right = Math.min(box.right, box.left + span.left + span.width - scroller().scrollLeft)
    return right - left < 8 ? null : { left, width: right - left, top: (seen ? middle : y) - 12, height: 24 }
  }
  const reveal = (zone: string) => {
    const span = spans.get(zone), el = scroller()
    if (!span) return
    const from = span.left - names - el.scrollLeft
    const shown = Math.min(from + span.width, el.clientWidth - names) - Math.max(0, from)
    if (shown >= Math.min(span.width, 240)) return
    const way = from - 24
    el.scrollLeft += reduced() ? way : Math.sign(way) * Math.max(1, Math.abs(way) * .18)
  }
  const cards = useCards({ root, groups, walk: 'rows', scroll: SCROLL, zoneAt, landsAt, reveal, closed, project, facts, view, set, openId, onOpen })
  const { held, menu, said, active } = cards
  const carried = held?.carried ? held.verdicts : null

  const scroller = () => root.current!.querySelector<HTMLElement>('.wor-scroll')!
  const middle = useRef<number | null>(null)
  const [seen, setSeen] = useState<Seen>({ top: 0, bottom: 1200, left: 0, right: 2400, sides: '', hidden: '' })
  const look = useRef(() => {})
  look.current = () => {
    const el = scroller()
    const view = el.clientWidth - names
    middle.current = scale.from + (el.scrollLeft + view / 2) / scale.dayWidth
    const low = Math.floor((el.scrollTop - NEAR) / STEP) * STEP, left = Math.floor((el.scrollLeft - NEAR) / STEP) * STEP
    const sides = dated.map(({ id }) => {
      const span = spans.get(id)!
      const from = span.left - names - el.scrollLeft
      return from + span.width < 24 ? 'b' : from > view - 24 ? 'a' : 'i'
    }).join('')
    const right = left + el.clientWidth + NEAR * 2
    const free = el.clientWidth - (root.current!.querySelector<HTMLElement>('.wor-controls')?.offsetWidth ?? 0) - 16
    const hidden = monthsIn(scale, left, right).filter(month => names + month.left - el.scrollLeft + month.label.length * 8 + 16 > free).map(month => month.day).join(' ')
    const next = { top: low, bottom: low + el.clientHeight + NEAR * 2, left, right, sides, hidden }
    setSeen(now => Object.keys(next).every(key => now[key as keyof Seen] === next[key as keyof Seen]) ? now : next)
  }
  useLayoutEffect(() => {
    const el = scroller()
    const day = middle.current ?? dayNumber(facts.today)
    el.scrollLeft = scale.x(day) - (el.clientWidth - names) / 2 + (middle.current === null ? (el.clientWidth - names) / 5 : 0)
    look.current()
  }, [scale, names])
  useLayoutEffect(() => { look.current() }, [main, tray, room])
  useLayoutEffect(() => {
    const el = scroller()
    const run = () => look.current()
    el.addEventListener('scroll', run, { passive: true })
    const size = new ResizeObserver(run)
    size.observe(el)
    return () => {
      el.removeEventListener('scroll', run)
      size.disconnect()
    }
  }, [])

  const glide = (left: number) => scroller().scrollTo({ left, behavior: reduced() ? 'instant' : 'smooth' })
  const toToday = () => glide(scale.x(dayNumber(facts.today)) - (scroller().clientWidth - names) * .3)
  const onFind = useCallback((group: OrderGroup) => {
    const el = root.current!.querySelector<HTMLElement>('.wor-scroll')!
    const span = spans.get(group.id)
    if (span) el.scrollTo({ left: span.left - names - 24, behavior: reduced() ? 'instant' : 'smooth' })
  }, [spans, names])
  const onToggle = (group: OrderGroup) => set({ closed: closed.includes(group.id) ? closed.filter(id => id !== group.id) : [...closed, group.id] })
  const onAddPhase = () => {
    let id = ''
    flushSync(() => { id = addPhase(project).id })
    const head = root.current?.querySelector(`[data-drop="${CSS.escape(id)}"]:not([data-tab])`)
    head?.scrollIntoView({ block: 'nearest' })
    glide(scroller().scrollWidth)
  }

  const isCurrent = ({ phase }: OrderGroup) => !!phase && phaseState(phase, facts.phases, facts.today) === 'current'
  const draw = (road: Road, offset: number) => {
    const near = (item: RoadItem) => item.top + offset + ROW > seen.top && item.top + offset < seen.bottom
    const kept = (item: RoadItem) => item.kind === 'row' && (item.row.id === active || item.row.id === held?.id)
    return (
      <>
        {road.parts.map(({ group, top, height }) => {
          const span = spans.get(group.id)
          return (
            <div key={group.id} className="wor-part" data-drop={group.id} data-name={[group.label, group.phase && (spanText(group.phase) || 'No dates')].filter(Boolean).join(', ')} data-verdict={carried?.get(group.id)?.kind} style={{ top, height }}>
              {span && <span className="wor-band" data-now={isCurrent(group) || undefined} style={span} />}
            </div>
          )
        })}
        {road === main && <span className="wor-today" style={{ left: today }} />}
        {road.items.filter(item => near(item) || kept(item)).map(item => {
          const { group, top } = item
          const span = spans.get(group.id) ?? null
          const side = SIDES[seen.sides[dated.indexOf(group)] ?? 'i'] ?? null
          if (item.kind === 'head') return <RoadmapHead key={`head-${group.id}`} group={group} top={top} current={isCurrent(group)} span={span} side={side} split={split} open={!closed.includes(group.id)} onToggle={onToggle} onFind={onFind} />
          if (item.kind === 'add') return (split || !span) && <div key={`add-${group.id}`} className="wor-add-row" role="listitem" style={{ top }}><Button kind="ghost" icon="plus" className="wob-plain wor-add" aria-label={`Add work order to ${group.label}`} onClick={() => onAdd(group)}>Add work order</Button></div>
          const { row } = item
          return <RoadmapRow key={row.id} row={row} group={group} top={top} at={item.at} of={group.rows.length} span={span} side={side} split={split} late={isLate(row, group.phase, facts.today)} open={openId === row.id} held={held?.id === row.id} menu={menu} onOpen={onOpen} onFind={onFind} />
        })}
      </>
    )
  }
  const today = names + scale.x(dayNumber(facts.today)) + scale.dayWidth / 2
  const months = monthsIn(scale, seen.left, seen.right)
  const ticks = ticksIn(scale, seen.left, seen.right)
  const hidden = new Set(seen.hidden.split(' ').map(Number))
  const monday = ticks.find(tick => tick.monday)
  const weeks = { '--week': `${scale.dayWidth * 7}px`, '--monday': `${names + (monday?.left ?? 0)}px` }

  return (
    <div ref={root} className="wor-view" style={{ '--names': `${names}px`, '--name-cell': `${names || NAMES}px`, '--room': `${room}px`, '--row': `${ROW}px` } as object} data-split={split || undefined} onPointerDown={cards.onPointerDown} onKeyDown={cards.onKeyDown} onFocus={cards.onFocus}>
      <div className="wor-scroll">
        <div className="wor-canvas" style={{ width: names + scale.width, ...weeks }}>
          <div className="wor-scale" style={{ height: HEAD }}>
            {split && <div className="wor-corner"><span>Name</span></div>}
            <div className="wor-days" aria-hidden="true">
              {months.map(month => <div key={month.day} className="wor-month" data-hidden={hidden.has(month.day) || undefined} style={{ left: names + month.left, width: month.width }}><span>{month.label}</span></div>)}
              <span className="wor-now" style={{ left: today }} />
              {ticks.map(tick => <span key={tick.day} className="wor-day" data-today={tick.day === dayNumber(facts.today) || undefined} style={{ left: names + tick.left, width: scale.dayWidth }}>{tick.label}</span>)}
            </div>
          </div>
          <div className="wor-rows" role="list" aria-label="Work orders by phase" style={{ height: main.height }}><span className="wor-side" />{draw(main, 0)}</div>
          <Button kind="ghost" className="wob-plain wor-tray" data-drop={loose.at(-1)!.id} data-tab={loose.at(-1)!.label} data-verdict={carried?.get(loose.at(-1)!.id)?.kind} onClick={() => scroller().scrollTo({ top: main.height, behavior: reduced() ? 'instant' : 'smooth' })}>
            <span className="wor-tray-in"><b>Not on the timeline</b><span className="wor-count">{waiting}</span><span className="wor-quiet">{waiting ? 'No phase, or a phase without dates' : 'Every work order has a phase with dates'}</span></span>
          </Button>
          <div className="wor-rows is-tray" role="list" aria-label="Not on the timeline" style={{ height: tray.height }}><span className="wor-side" />{draw(tray, main.height + ROW)}</div>
        </div>
      </div>
      <div className="wor-toggle"><IconButton size="sm" icon="sidebar" label={split ? 'Hide names' : 'Show names'} aria-expanded={split} onClick={() => setSplit(now => !now)} /></div>
      <RoadmapControls zoom={zoom} onZoom={setZoom} onStep={by => glide(scroller().scrollLeft + by * (scroller().clientWidth - names) * .7)} onToday={toToday} onAddPhase={onAddPhase} />
      <div role="status" className="sr-only">{said}</div>
    </div>
  )
}
