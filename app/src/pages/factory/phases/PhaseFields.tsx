import { useEffect, useId, useRef, useState } from 'react'
import type { FactoryPhase } from '../../../../../shared/index.ts'
import { Button, DatePopover, Input, toast, usePopover } from '../../../design-system/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { todayISO } from '../../../lib/issueFields.ts'
import { useKeptField } from '../../../lib/keptField/keptField.ts'
import { dateText, editPhase, endsBeforeStart, isoDay, lengthText, nameTaken, overlapOf, type Dates } from './phases.ts'
import './phases.css'

type FieldProps = { phase: FactoryPhase; phases: readonly FactoryPhase[] }

const NAME = 120

export function PhaseName({ phase, phases }: FieldProps) {
  const field = useKeptField('factoryPhases', phase.id, 'name', phase.name)
  const [problem, setProblem] = useState('')
  const taken = useRef('')
  const note = useId()
  useEffect(() => () => {
    if (!taken.current) return
    saveDraft(field.key, '')
    toast(`“${taken.current}” is taken. Not renamed.`, { tone: 'error' })
  }, [field.key])
  const forget = () => {
    field.forget()
    setProblem('')
    taken.current = ''
  }
  const save = () => {
    if (!field.typed) return
    const name = field.text.trim()
    if (name && name !== phase.name && nameTaken(phases, phase.id, name)) {
      taken.current = name
      return setProblem('Another phase has this name. Choose a different one.')
    }
    field.finish(next => editPhase(phase.id, { name: next }))
    setProblem('')
    taken.current = ''
  }
  return (
    <div className="ph-name">
      <Input size="sm" className="ph-name-field" aria-label={`Name of ${phase.name}`} value={field.text} maxLength={NAME} autoComplete="off"
        invalid={!!problem} aria-describedby={problem ? note : undefined}
        onChange={e => { field.type(e.target.value); setProblem(''); taken.current = '' }}
        onBlur={save}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          } else if (e.key === 'Escape' && field.typed) {
            e.preventDefault()
            e.stopPropagation()
            forget()
          }
        }} />
      <p id={note} role="alert" className="ph-problem">{problem}</p>
    </div>
  )
}

type DayProps = { name: 'Start' | 'End'; phase: FactoryPhase; value: string | null; invalid: boolean; note: string | undefined; pick: (day: string | null) => void }

function Day({ name, phase, value, invalid, note, pick }: DayProps) {
  const menu = usePopover<HTMLButtonElement>()
  const label = `${name} of ${phase.name}`
  return (
    <>
      <Button ref={menu.ref} kind="ghost" size="sm" className="ph-day" data-empty={!value || undefined} data-invalid={invalid || undefined} aria-label={`${label}: ${value ? dateText(value) : 'no date'}`} aria-describedby={note}
        aria-haspopup="dialog" aria-expanded={menu.open} onClick={menu.toggle}>{value ? dateText(value) : name}</Button>
      {menu.open && <DatePopover anchor={menu.anchor} onClose={menu.close} label={label} value={value} today={todayISO()} onChange={day => pick(day && isoDay(day))} />}
    </>
  )
}

export function PhaseDates({ phase, phases }: FieldProps) {
  const [typed, setTyped] = useState<Dates | null>(null)
  const note = useId()
  const { start, end } = typed ?? phase
  useEffect(() => { setTyped(null) }, [phase.start, phase.end])
  const pick = (change: Partial<Dates>) => {
    const next = { start, end, ...change }
    if (endsBeforeStart(next)) return setTyped(next)
    setTyped(null)
    editPhase(phase.id, next)
  }
  const over = typed ? null : overlapOf(phases, phase)
  const problem = typed ? `Not saved: it ends before it starts. Choose an end on or after ${dateText(typed.start!)}.` : over ? `Starts before ${over.name} ends, on ${dateText(over.end!)}.` : ''
  return (
    <div className="ph-dates">
      <span className="ph-days">
        <Day name="Start" phase={phase} value={start} invalid={false} note={problem ? note : undefined} pick={day => pick({ start: day })} />
        <span className="ph-to">to</span>
        <Day name="End" phase={phase} value={end} invalid={!!typed} note={problem ? note : undefined} pick={day => pick({ end: day })} />
        <span className="ph-length">{lengthText({ start, end })}</span>
      </span>
      <p id={note} role="status" className={typed ? 'ph-problem' : 'ph-note'}>{problem}</p>
    </div>
  )
}
