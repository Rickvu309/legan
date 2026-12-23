import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, EmptyState } from '../../../design-system/index.ts'
import { addPhase } from '../phases/phases.ts'
import { orderCount } from './orders-bulk.ts'
import { OrdersNothing } from './OrdersNothing.tsx'
import { RoadmapList } from './RoadmapList.tsx'
import { RoadmapTimeline } from './RoadmapTimeline.tsx'
import { phaseGroups } from './roadmapRows.ts'
import type { OrdersViewProps } from './viewProps.ts'
import './orders-board.css'
import './orders-roadmap.css'

const NARROW = 640

export function OrdersRoadmap(props: OrdersViewProps) {
  const { project, rows, arranged, facts, view, onClear } = props
  const root = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  const groups = useMemo(() => phaseGroups(rows, arranged, view, facts), [rows, arranged, view, facts])
  useLayoutEffect(() => {
    const node = root.current
    if (!node) return
    const measure = () => setRoom(node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const body = () => {
    if (!arranged.count && arranged.narrowed) return <OrdersNothing onClear={onClear} />
    if (!facts.phases.length) return (
      <EmptyState variant="compact" illustration="issues" title="No phases yet"
        text={`A phase is a stretch of time with the work orders planned for it. ${orderCount(rows.length)} without a phase ${rows.length === 1 ? 'waits' : 'wait'} until you add one.`}>
        <Button kind="primary" icon="plus" onClick={() => addPhase(project)}>Add the first phase</Button>
      </EmptyState>
    )
    if (!room) return null
    return room < NARROW ? <RoadmapList {...props} groups={groups} /> : <RoadmapTimeline {...props} groups={groups} room={room} />
  }
  return <div ref={root} className="wor">{body()}</div>
}
