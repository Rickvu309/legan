import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Board, Button, NothingFound, useCut } from '../../../design-system/index.ts'
import { phaseState } from '../phases/phases.ts'
import { BoardBar } from './BoardBar.tsx'
import { BoardGlyph } from './BoardGlyph.tsx'
import { BoardLane, ScrollY } from './BoardLane.tsx'
import { useCards } from './dragCards.ts'
import type { OrdersViewProps } from './view.ts'
import { ORDERS } from './orders-bulk.ts'
import './orders-board.css'

const ScrollX = '.board'
const SCROLL = { x: ScrollX, y: ScrollY }

const NONE: ReadonlySet<string> = new Set()

function TabName({ id, name, onCut }: { id: string; name: string; onCut: (id: string, cut: boolean) => void }) {
  const [text, cut] = useCut<HTMLSpanElement>()
  useLayoutEffect(() => { onCut(id, cut) }, [id, cut, onCut])
  return <span ref={text} className="wob-switch-name">{name}</span>
}

export function OrdersBoard(props: OrdersViewProps) {
  const { arranged: { groups, count, narrowed }, onClear } = props
  return count === 0 && narrowed ? <NothingFound noun={ORDERS} onClear={onClear} /> : <Lanes {...props} groups={groups} />
}

function Lanes({ project, facts, view, set, openId, onOpen, onAdd, groups }: OrdersViewProps & { groups: OrdersViewProps['arranged']['groups'] }) {
  const root = useRef<HTMLDivElement>(null)
  const { held, menu, said, active, onKeyDown, onFocus, onPointerDown } = useCards({ root, groups, walk: 'columns', scroll: SCROLL, project, facts, view, set, openId, onOpen })
  const labels = useMemo(() => new Map(facts.labels.map(one => [one.id, one])), [facts.labels])
  const [at, setAt] = useState(0)
  const [cutTabs, setCutTabs] = useState(NONE)
  const onCut = useCallback((id: string, cut: boolean) => setCutTabs(now => now.has(id) === cut ? now : new Set(cut ? [...now, id] : [...now].filter(one => one !== id))), [])
  const board = () => root.current!.querySelector<HTMLElement>(ScrollX)!
  const lanes = () => [...root.current!.querySelectorAll<HTMLElement>('.wob-lane')]
  const show = (i: number, behavior: ScrollBehavior = 'instant') => {
    const lane = lanes()[i]
    if (lane) board().scrollTo({ left: lane.offsetLeft - parseFloat(getComputedStyle(board()).paddingLeft), behavior })
  }
  useLayoutEffect(() => {
    const now = groups.findIndex(({ phase }) => phase && phaseState(phase, facts.phases, facts.today) === 'current')
    const lane = lanes()[now]
    if (lane && lane.offsetLeft + lane.offsetWidth > board().clientWidth) show(now)
  }, [view.group])
  useLayoutEffect(() => {
    const el = board()
    const read = () => {
      const all = lanes()
      const near = all.findIndex(one => one.offsetLeft + one.offsetWidth / 2 > el.scrollLeft)
      setAt(near < 0 ? all.length - 1 : near)
    }
    read()
    el.addEventListener('scroll', read, { passive: true })
    return () => el.removeEventListener('scroll', read)
  }, [groups.length])
  const tabs = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const tab = tabs.current?.children[at] as HTMLElement | undefined
    if (tab?.offsetParent) tabs.current!.scrollTo({ left: tab.offsetLeft - (tabs.current!.clientWidth - tab.offsetWidth) / 2, behavior: 'instant' })
  }, [at])

  return (
    <div ref={root} className="wob-board" onPointerDown={onPointerDown} onKeyDown={onKeyDown} onFocus={onFocus}>
      <div ref={tabs} className="wob-switch" role="group" aria-label="Column">
        {groups.map((group, i) => (
          <Button key={group.id} kind="ghost" className="wob-plain wob-switch-tab" aria-pressed={at === i} data-drop={group.id} data-tab={group.label} data-verdict={held?.carried ? held.verdicts.get(group.id)?.kind : undefined} onClick={() => show(i)}>
            <BoardGlyph group={group} /><TabName id={group.id} name={group.label} onCut={onCut} /><span className="wob-switch-count">{group.rows.length}</span>
          </Button>
        ))}
      </div>
      <Board>
        {groups.map(group => <BoardLane key={group.id} group={group} named={cutTabs.has(group.id)} phases={facts.phases} today={facts.today} labels={labels} openId={openId} active={active} held={held} menu={menu} onOpen={onOpen} onAdd={onAdd} />)}
      </Board>
      <BoardBar within={root} scroller={ScrollX} axis="x" />
      <div role="status" className="sr-only">{said}</div>
    </div>
  )
}
