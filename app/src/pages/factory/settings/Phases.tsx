import { useMemo, useRef, useState, type PointerEvent } from 'react'
import type { FactoryPhase, Project } from '../../../../../shared/index.ts'
import { Button, EmptyState, SegmentedControl, SettingsCard, SettingsSection, SplitButton, toast, useFlip } from '../../../design-system/index.ts'
import { getState, insert, patch, uid, update, useStore } from '../../../lib/store.ts'
import { useRecords } from '../kit/useEdits.ts'
import { todayISO } from './today.ts'
import { PhaseRow, type PhaseField } from './PhaseRow.tsx'
import { byOrder, currentPhase, dateProblem, daysText, deliveredCounts, isPast, moveAfter, nameTaken, nextPhase, overlapOf, phaseDates, reordered, scheduleText } from './phases.ts'
import { nowISO } from '../kit/clock.ts'

const NONE: never[] = []
const WEEKS = [1, 2, 4, 6]

type Fields = Partial<Omit<FactoryPhase, 'id' | 'project'>>

const setPhases = (changes: ReadonlyMap<string, Fields>) =>
  update(s => ({ factoryPhases: (s.factoryPhases ?? NONE).map(one => changes.has(one.id) ? { ...one, ...changes.get(one.id) } : one) }))

function change(changes: ReadonlyMap<string, Fields>, said: string) {
  const old = new Map((getState().factoryPhases ?? NONE).filter(one => changes.has(one.id)).map(({ id, start, end, order, archivedAt }) => [id, { start, end, order, archivedAt: archivedAt ?? null }]))
  setPhases(changes)
  toast(said, { action: 'Undo', onAction: () => setPhases(old), replaceKey: 'factory-phases' })
}

type Drag = { id: string; to: number }

export function Phases({ project }: { project: Project }) {
  const all = useStore(s => s.factoryPhases) ?? NONE
  const orders = useRecords('workOrders', project.id)
  const counts = useMemo(() => deliveredCounts(orders), [orders])
  const today = todayISO()
  const [view, setView] = useState('active')
  const [editing, setEditing] = useState<string | null>(null)
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null)
  const [asked, setAsked] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [said, setSaid] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const { phases, active, past } = useMemo(() => {
    const phases = all.filter(one => one.project === project.id).toSorted(byOrder)
    return { phases, active: phases.filter(one => !isPast(one, today)), past: phases.filter(one => isPast(one, today)).toReversed() }
  }, [all, project.id, today])
  const showsPast = view === 'past' && past.length > 0
  const preview = drag ? reordered(active, drag.id, drag.to, today) : NONE
  const shown = showsPast ? past : preview.length ? preview : active
  const current = currentPhase(phases, today)
  const moves = asked ? moveAfter(phases, asked, {}) : NONE
  useFlip(list, [shown.map(one => one.id).join()], { skipOnKey: true })

  const focusOn = (id: string | undefined, selector = '.fac-set-name') => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(id ? `[data-id="${CSS.escape(id)}"] ${selector}` : selector)?.focus())

  const add = (days?: number, dated = true) => {
    const draft = nextPhase(phases, today, days)
    const phase: FactoryPhase = { id: uid('phase'), project: project.id, ...draft, ...(!dated && { start: null, end: null }) }
    setView('active')
    insert('factoryPhases', phase)
    setEditing(phase.id)
  }

  const setDate = (phase: FactoryPhase, field: PhaseField, day: string | null) => {
    const next = { ...phase, [field]: day }
    const text = dateProblem(next, field)
    setRefused(text ? { id: phase.id, text } : null)
    if (text || day === phase[field]) return
    const wasPast = isPast(phase, today)
    const nowPast = isPast(next, today)
    const dates = { start: next.start, end: next.end }
    if (wasPast === nowPast) patch('factoryPhases', phase.id, dates)
    else change(new Map([[phase.id, dates]]), nowPast ? 'Moved to Past' : 'Moved to Active')
    if (wasPast && !nowPast) setView('active')
    setAsked(phase.id)
  }

  const rename = (phase: FactoryPhase, name: string): string | null => {
    const text = nameTaken(phases, phase.id, name) ? `This project already has a phase called ${name}.` : null
    setRefused(text ? { id: phase.id, text } : null)
    if (!text) patch('factoryPhases', phase.id, { name })
    return text
  }

  const place = (id: string, to: number) => {
    const next = reordered(active, id, to, today)
    if (!next.length) return
    const held = document.activeElement
    change(new Map(next.map(({ id, start, end, order }) => [id, { start, end, order }])), 'Phases reordered')
    const at = next.findIndex(one => one.id === id)
    setSaid(`${next[at]!.name} is now ${at + 1} of ${next.length}. ${phaseDates(next[at]!, today)}.`)
    requestAnimationFrame(() => { if (held instanceof HTMLElement && held.isConnected && document.activeElement === document.body) held.focus() })
  }

  const archive = (phase: FactoryPhase) => {
    const at = shown.findIndex(one => one.id === phase.id)
    change(new Map([[phase.id, { archivedAt: nowISO() }]]), 'Phase archived')
    focusOn((shown[at + 1] ?? shown[at - 1])?.id)
  }

  const grab = (id: string, from: number) => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || drag || active.length < 2) return
    const grip = event.currentTarget
    const pointer = event.pointerId
    let to = from
    const stop = new AbortController()
    grip.setPointerCapture(pointer)
    setDrag({ id, to })
    const end = (keep: boolean) => {
      stop.abort()
      setDrag(null)
      if (keep) place(id, to)
    }
    const on = <K extends keyof HTMLElementEventMap>(type: K, run: (e: HTMLElementEventMap[K]) => void) => grip.addEventListener(type, run, { signal: stop.signal })
    on('pointermove', e => {
      if (e.pointerId !== pointer || !list.current) return
      const y = e.clientY - list.current.getBoundingClientRect().top
      const others = [...list.current.children].filter((one): one is HTMLElement => one instanceof HTMLElement && one.dataset['id'] !== id)
      const next = others.filter(one => one.offsetTop + one.offsetHeight / 2 < y).length
      if (next === to) return
      to = next
      setDrag({ id, to })
    })
    on('pointerup', () => end(true))
    on('pointercancel', () => end(false))
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      end(false)
    }, { signal: stop.signal, capture: true })
  }

  const closeMoves = () => {
    if (asked) focusOn(asked, '.fac-set-date:last-child')
    setAsked(null)
  }

  const applyMoves = () => {
    change(new Map(moves.map(one => [one.id, one.to])), moves.length === 1 ? '1 phase moved' : `${moves.length} phases moved`)
    closeMoves()
  }

  const names = `To make room, ${moves.length === 1 ? '1 later phase moves' : `${moves.length} later phases move`}`

  return (
    <SettingsSection title="Schedule" description={phases.length ? scheduleText(phases, today) : 'Dated steps that group work orders, such as a release.'} actions={phases.length > 0 && (
      <SplitButton variant="secondary" icon="plus" menuLabel="Choose a length" onClick={() => add()} menuItems={[
        ...WEEKS.map(weeks => ({ id: `w${weeks}`, label: daysText(weeks * 7), onSelect: () => add(weeks * 7) })),
        { separator: true },
        { id: 'bare', label: 'Without dates', onSelect: () => add(undefined, false) },
      ]}>Add phase</SplitButton>
    )}>
      <p className="sr-only" role="status">{said}</p>
      {past.length > 0 && (
        <SegmentedControl className="fac-set-view" variant="inset" label="Phases shown" value={showsPast ? 'past' : 'active'} onChange={setView}
          options={[{ id: 'active', label: `Active ${active.length}` }, { id: 'past', label: `Past ${past.length}` }]} />
      )}
      <SettingsCard flush className="fac-set-card">
        {!phases.length && <EmptyState variant="compact" title="No phases yet" text="The first one starts today and lasts 4 weeks. You can change both." action={<Button kind="primary" icon="plus" onClick={() => add()}>Add phase</Button>} />}
        {phases.length > 0 && !shown.length && <EmptyState variant="compact" title="No active phases" text="Every phase has ended or is archived." />}
        {shown.length > 0 && (
          <ul className="fac-set-phases" ref={list} data-moving={!!drag || undefined}>
            {shown.map((phase, n) => {
              const over = !drag && !showsPast && phase.id !== asked && !moves.some(one => one.id === phase.id) ? overlapOf(phases, phase) : null
              return (
                <PhaseRow key={phase.id} phase={phase} today={today} current={phase.id === current?.id} editing={editing === phase.id}
                  onEditing={on => {
                    setEditing(on ? phase.id : null)
                    if (on) setRefused(null)
                  }} onRename={name => rename(phase, name)} count={counts.get(phase.id) ?? null}
                  onDate={(field, day) => setDate(phase, field, day)}
                  onArchive={() => archive(phase)}
                  onRestore={() => change(new Map([[phase.id, { archivedAt: null }]]), 'Phase restored')}
                  problem={refused?.id === phase.id ? refused.text : null}
                  overlap={over && `Overlaps ${over.name} by ${daysText(over.days)}.`}
                  move={showsPast || active.length < 2 ? undefined : { first: n === 0, last: n === shown.length - 1, dragging: drag?.id === phase.id, by: step => place(phase.id, n + step), grab: grab(phase.id, n) }}>
                  {asked === phase.id && moves.length > 0 && (
                    <div className="fac-set-moves" role="group" aria-label={names}>
                      <p className="fac-set-moves-title" role="status">{names}:</p>
                      <ul>
                        {moves.map(one => (
                          <li key={one.id}>
                            <span className="fac-set-moves-name">{one.name}</span>
                            <span>{phaseDates(one.to, today)}</span>
                            <span className="fac-set-moves-by">{daysText(one.days)} later</span>
                          </li>
                        ))}
                      </ul>
                      <div className="fac-set-moves-acts">
                        <Button kind="primary" size="sm" onClick={applyMoves}>{moves.length === 1 ? 'Move 1 phase' : `Move ${moves.length} phases`}</Button>
                        <Button size="sm" onClick={closeMoves}>Leave dates</Button>
                      </div>
                    </div>
                  )}
                </PhaseRow>
              )
            })}
          </ul>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
