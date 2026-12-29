import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { FactoryPhase } from '../../../../../shared/index.ts'
import { ActionMenu, Badge, Button, DatePopover, Icon, Input, usePopover } from '../../../design-system/index.ts'
import { Grip, type Move } from './useReorder.tsx'
import { useKeptField } from '../../../lib/keptField/keptField.ts'
import { useStore } from '../../../lib/store.ts'
import { nameKey } from '../phases/phases.ts'
import { isoDay } from './today.ts'
import { dayText, phaseDates, phaseLength } from './phases.ts'

export type PhaseField = 'start' | 'end'

const NAME_LENGTH = 120

type NameProps = { phase: FactoryPhase; editing: boolean; onEditing: (on: boolean) => void; onRename: (name: string) => string | null }

function NameEdit({ phase, onRename, onDone }: Pick<NameProps, 'phase' | 'onRename'> & { onDone: (refocus: boolean) => void }) {
  const field = useKeptField(nameKey(phase.id), phase.name)
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    done.current = false
    input.current?.focus()
    input.current?.select()
  }, [])
  const finish = (save: boolean, leaving = false) => {
    if (done.current) return
    done.current = true
    const name = input.current?.value.trim()
    const refused = save && name && name !== phase.name ? onRename(name) : null
    if (!refused || leaving) {
      field.forget()
      return onDone(!leaving)
    }
    done.current = false
    input.current?.focus()
  }
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
    e.preventDefault()
    e.stopPropagation()
    finish(e.key === 'Enter')
  }
  return <Input ref={input} size="sm" className="fac-set-name-input" aria-label="Phase name" defaultValue={field.text} maxLength={NAME_LENGTH} onChange={e => field.type(e.target.value)} onKeyDown={keys} onBlur={() => finish(true, true)} />
}

function PhaseName({ phase, editing, onEditing, onRename }: NameProps) {
  const button = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    button.current?.focus()
  }, [editing])
  return editing
    ? <NameEdit phase={phase} onRename={onRename} onDone={back => {
        refocus.current = back
        onEditing(false)
      }} />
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
  move?: Move | undefined
  children?: ReactNode
}

export function PhaseRow({ phase, today, current = false, editing, onEditing, onRename, count, onDate, onArchive, onRestore, problem, overlap, move, children }: PhaseRowProps) {
  const archived = !!phase.archivedAt
  const length = phaseLength(phase)
  return (
    <li className="fac-set-phase" data-flip-key={phase.id} data-id={phase.id} data-dragging={move?.dragging || undefined} aria-current={current || undefined} onKeyDown={editing ? undefined : move?.keys}>
      <div className="fac-set-line">
        {move && <Grip name={phase.name} move={move} />}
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
