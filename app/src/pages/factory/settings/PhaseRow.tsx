import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { FactoryPhase } from '../../../../../shared/index.ts'
import { ActionMenu, Badge, Button, DatePopover, Icon, IconButton, Input, usePopover } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { isoDay } from './today.ts'
import { dayText, phaseDates, phaseLength } from './phases.ts'

export type PhaseField = 'start' | 'end'

const NAME_LENGTH = 120

type NameProps = { phase: FactoryPhase; editing: boolean; onEditing: (on: boolean) => void; onRename: (name: string) => string | null }

function PhaseName({ phase, editing, onEditing, onRename }: NameProps) {
  const button = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const refocus = useRef(false)
  const done = useRef(false)
  useEffect(() => {
    if (editing) {
      done.current = false
      input.current?.focus()
      input.current?.select()
    } else if (refocus.current) {
      refocus.current = false
      button.current?.focus()
    }
  }, [editing])
  const finish = (save: boolean, leaving = false) => {
    if (done.current) return
    done.current = true
    const name = input.current?.value.trim()
    const refused = save && name && name !== phase.name ? onRename(name) : null
    if (!refused || leaving) return onEditing(false)
    done.current = false
    refocus.current = false
    input.current?.focus()
  }
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
    e.preventDefault()
    e.stopPropagation()
    refocus.current = true
    finish(e.key === 'Enter')
  }
  return editing
    ? <Input ref={input} size="sm" className="fac-set-name-input" aria-label="Phase name" defaultValue={phase.name} maxLength={NAME_LENGTH} onKeyDown={keys} onBlur={() => finish(true, true)} />
    : <Button ref={button} kind="ghost" className="fac-set-field fac-set-name" aria-label={`${phase.name}, rename`} onClick={() => onEditing(true)}>{phase.name}</Button>
}

type DateProps = { phase: FactoryPhase; field: PhaseField; today: string; onDate: (field: PhaseField, day: string | null) => void }

function PhaseDate({ phase, field, today, onDate }: DateProps) {
  const pop = usePopover<HTMLButtonElement>()
  const weekStart = useStore(s => s.settings.preferences.weekStart) as 'Monday' | 'Sunday' | 'Saturday'
  const day = phase[field]
  const label = field === 'start' ? 'Start date' : 'End date'
  return (
    <>
      <Button ref={pop.ref} kind="ghost" className="fac-set-field fac-set-date" data-empty={!day || undefined} aria-haspopup="dialog" aria-expanded={pop.open}
        aria-label={day ? `${label} of ${phase.name}: ${dayText(day)}` : `Set ${label.toLowerCase()} of ${phase.name}`} onClick={pop.toggle}>
        {day ? dayText(day, today) : field === 'start' ? 'Set start' : 'Set end'}
      </Button>
      {pop.open && <DatePopover anchor={pop.anchor} onClose={pop.close} label={`${label} of ${phase.name}`} weekStart={weekStart} today={today}
        value={day ?? (field === 'end' ? phase.start : phase.end)} onChange={date => onDate(field, date && isoDay(date))} />}
    </>
  )
}

export type PhaseRowProps = {
  phase: FactoryPhase
  today: string
  current?: boolean
  editing: boolean
  onEditing: (on: boolean) => void
  onRename: (name: string) => string | null
  count?: string | null
  onDate: (field: PhaseField, day: string | null) => void
  onArchive: () => void
  onRestore: () => void
  problem?: string | null | undefined
  overlap?: string | null | undefined
  move?: { first: boolean; last: boolean; dragging: boolean; by: (step: 1 | -1) => void; grab: (event: PointerEvent<HTMLElement>) => void } | undefined
  children?: ReactNode
}

export function PhaseRow({ phase, today, current = false, editing, onEditing, onRename, count, onDate, onArchive, onRestore, problem, overlap, move, children }: PhaseRowProps) {
  const archived = !!phase.archivedAt
  const length = phaseLength(phase)
  const keys = (e: KeyboardEvent) => {
    if (!move || editing || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault()
    e.stopPropagation()
    move.by(e.key === 'ArrowUp' ? -1 : 1)
  }
  return (
    <li className="fac-set-phase" data-flip-key={phase.id} data-id={phase.id} data-dragging={move?.dragging || undefined} aria-current={current || undefined} onKeyDown={keys}>
      <div className="fac-set-line">
        {move && <span className="fac-set-handle"><IconButton icon="facGrip" size="sm" className="fac-set-grip" label={`Reorder ${phase.name}`} tooltip="Drag to reorder" keys="Alt ↑↓" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onPointerDown={move.grab} /></span>}
        <span className="fac-set-title">{archived ? <span className="fac-set-name is-text">{phase.name}</span> : <PhaseName phase={phase} editing={editing} onEditing={onEditing} onRename={onRename} />}{count && <span className="fac-set-count">{count}</span>}</span>
        <span className="fac-set-when">
          {archived
            ? <span className="fac-set-dates is-text">{phaseDates(phase, today)}</span>
            : <span className="fac-set-dates">
                <PhaseDate phase={phase} field="start" today={today} onDate={onDate} />
                <span aria-hidden="true">–</span>
                <PhaseDate phase={phase} field="end" today={today} onDate={onDate} />
              </span>}
          <span className="fac-set-length">{length}</span>
        </span>
        {current && <span className="fac-set-state"><Badge tone="accent">Current</Badge></span>}
        {archived
          ? <Button size="sm" className="fac-set-act fac-set-restore" aria-label={`Restore ${phase.name}`} onClick={onRestore}>Restore</Button>
          : <ActionMenu className="fac-set-act" label={`Actions for ${phase.name}`} items={[
              { id: 'rename', label: 'Rename', icon: 'edit', onSelect: () => onEditing(true) },
              ...(move ? [
                { id: 'up', label: 'Move up', icon: 'chevronUp', shortcut: 'Alt ↑', disabled: move.first, onSelect: () => move.by(-1) },
                { id: 'down', label: 'Move down', icon: 'chevronDown', shortcut: 'Alt ↓', disabled: move.last, onSelect: () => move.by(1) },
              ] : []),
              { separator: true },
              { id: 'archive', label: 'Archive', icon: 'folder', onSelect: onArchive },
            ]} />}
      </div>
      {problem && <p className="fac-set-note is-problem" role="alert"><Icon name="alertCircle" />{problem}</p>}
      {!problem && overlap && <p className="fac-set-note"><Icon name="info" />{overlap}</p>}
      {children}
    </li>
  )
}
