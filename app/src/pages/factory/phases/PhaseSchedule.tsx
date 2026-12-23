import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { FactoryPhase, WorkOrder } from '../../../../../shared/index.ts'
import { Button, EmptyState, IconButton, Menu, SettingsCard, SettingsSection, Tag, toast, usePopover } from '../../../design-system/index.ts'
import { useRecords } from '../kit/useEdits.ts'
import { PhaseDates, PhaseName } from './PhaseFields.tsx'
import { addPhase, deletePhase, editPhase, orderAt, phaseState, usePhases, type PhaseState } from './phases.ts'
import { usePhaseDrag } from './usePhaseDrag.ts'
import './phases.css'

const STATES: Record<PhaseState, string> = { done: 'Done', current: 'Current', planned: 'Planned', undated: 'No dates' }

type Count = { total: number; done: number }

const EMPTY: Count = { total: 0, done: 0 }

function countsOf(orders: readonly WorkOrder[]): Map<string, Count> {
  const counts = new Map<string, Count>()
  for (const { phase, stage } of orders) {
    if (!phase) continue
    const { total, done } = counts.get(phase) ?? EMPTY
    counts.set(phase, { total: total + 1, done: done + (stage === 'delivered' ? 1 : 0) })
  }
  return counts
}

const countText = ({ total, done }: Count): string => total ? `${done} of ${total} delivered` : 'No work orders'

type RowProps = { phase: FactoryPhase; phases: readonly FactoryPhase[]; count: Count; at: number; move: (id: string, to: number) => void; remove: (phase: FactoryPhase) => void }

function PhaseRow({ phase, phases, count, at, move, remove }: RowProps) {
  const menu = usePopover<HTMLButtonElement>()
  const state = phaseState(phase)
  return (
    <>
      <div className="ph-main">
        <PhaseName phase={phase} phases={phases} />
        <PhaseDates phase={phase} phases={phases} />
      </div>
      <div className="ph-side">
        <Tag tone={state === 'current' ? 'info' : 'neutral'}>{STATES[state]}</Tag>
        <span className="ph-count">{countText(count)}</span>
      </div>
      <IconButton ref={menu.ref} icon="more" size="sm" label={`Actions for ${phase.name}`} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={200} label={`Actions for ${phase.name}`} items={[
          { id: 'up', label: 'Move up', icon: 'chevronUp', shortcut: '⌥ ↑', disabled: at === 0, onSelect: () => move(phase.id, at - 1) },
          { id: 'down', label: 'Move down', icon: 'chevronDown', shortcut: '⌥ ↓', disabled: at === phases.length - 1, onSelect: () => move(phase.id, at + 1) },
          { separator: true },
          { id: 'delete', label: 'Delete phase', icon: 'trash', danger: true, onSelect: () => remove(phase) },
        ]} />
      )}
    </>
  )
}

export function PhaseSchedule({ project }: { project: string }) {
  const phases = usePhases(project)
  const orders = useRecords('workOrders', project)
  const counts = useMemo(() => countsOf(orders), [orders])
  const list = useRef<HTMLOListElement>(null)
  const adder = useRef<HTMLButtonElement>(null)
  const focus = useRef<(() => HTMLElement | null | undefined) | null>(null)
  const [said, setSaid] = useState('')
  useLayoutEffect(() => {
    const target = focus.current?.()
    focus.current = null
    if (target && target !== document.activeElement) target.focus()
  })

  const rowAt = (id: string) => list.current?.querySelector<HTMLElement>(`[data-phase="${CSS.escape(id)}"]`)
  const move = (id: string, to: number) => {
    const phase = phases.find(one => one.id === id)
    if (!phase || to < 0 || to >= phases.length) return
    editPhase(id, { order: orderAt(phases, id, to) })
    setSaid(`${phase.name} is now ${to + 1} of ${phases.length}.`)
  }
  const { dragging, press, styleOf } = usePhaseDrag(list, phases.map(one => one.id), move)
  const keys = (e: KeyboardEvent<HTMLElement>, id: string, at: number) => {
    if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !e.currentTarget.contains(e.target as Node)) return
    e.preventDefault()
    const held = document.activeElement as HTMLElement | null
    focus.current = () => held
    move(id, e.key === 'ArrowUp' ? at - 1 : at + 1)
  }
  const add = () => {
    const { id } = addPhase(project)
    focus.current = () => {
      const field = rowAt(id)?.querySelector('input')
      field?.select()
      return field
    }
  }
  const remove = (phase: FactoryPhase) => {
    const at = phases.indexOf(phase)
    const next = phases[at + 1] ?? phases[at - 1]
    focus.current = () => (next && rowAt(next.id)?.querySelector<HTMLElement>('input')) || adder.current
    const undo = deletePhase(phase)
    toast(`${phase.name} deleted`, { action: 'Undo', onAction: undo, replaceKey: `phase-delete-${phase.id}` })
  }

  return (
    <SettingsSection title="Phases" description="Work orders go through phases one after another. The dates decide which phase is current." actions={
      <Button ref={adder} size="sm" icon="plus" onClick={add}>Add phase</Button>
    }>
      <SettingsCard flush>
        {phases.length ? (
          <ol ref={list} className="ph-list" data-dragging={dragging ? '' : undefined}>
            {phases.map((phase, at) => (
              <li key={phase.id} data-phase={phase.id} className="ph-row" data-lifted={dragging === phase.id || undefined} style={styleOf(at)} onKeyDown={e => keys(e, phase.id, at)}>
                <span className="ph-grip" aria-hidden="true" onPointerDown={e => press(e, phase.id)} />
                <PhaseRow phase={phase} phases={phases} count={counts.get(phase.id) ?? EMPTY} at={at} move={move} remove={remove} />
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState variant="compact" title="No phases yet" text="A phase groups the work orders that are planned for the same weeks.">
            <Button kind="primary" onClick={add}>Add phase</Button>
          </EmptyState>
        )}
      </SettingsCard>
      <p className="sr-only" role="status">{said}</p>
    </SettingsSection>
  )
}
