import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type RefObject } from 'react'
import { ActionMenu, Button, Input, toast } from '../../../design-system/index.ts'
import { amountStyle, movedRow, numberFrom, numberText, withoutRow, withRow, withRowAt } from './rowEdits.ts'
import './DataRows.css'

const focusLater = (list: RefObject<HTMLDivElement | null>, selector: string) => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(selector)?.focus())
const fieldAt = (row: number, field: string) => `[data-row="${row}"] [data-field="${field}"]`

type NumberFieldProps = Omit<ComponentProps<typeof Input>, 'value'> & {
  value: number
  onValue: (value: number) => void
  locale: string
}

export function NumberField({ value, onValue, locale, ...props }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft != null && numberFrom(draft, locale) == null
  return (
    <Input size="sm" inputMode="decimal" autoComplete="off" value={draft ?? numberText(value, locale)} aria-invalid={invalid || undefined}
      onChange={e => {
        setDraft(e.target.value)
        const number = numberFrom(e.target.value, locale)
        if (number != null) onValue(number)
      }}
      onBlur={() => setDraft(null)} {...props} />
  )
}

type RowMenuProps = {
  index: number
  count: number
  noun: string
  onMove: (from: number, to: number) => void
  onRemove: (index: number) => void
}

function RowMenu({ index, count, noun, onMove, onRemove }: RowMenuProps) {
  return (
    <ActionMenu label={`${noun} ${index + 1} actions`} className="dk-rows-menu" items={[
      { id: 'up', label: 'Move up', shortcut: '⌥ ↑', disabled: index === 0, onSelect: () => onMove(index, index - 1) },
      { id: 'down', label: 'Move down', shortcut: '⌥ ↓', disabled: index === count - 1, onSelect: () => onMove(index, index + 1) },
      { separator: true },
      { id: 'delete', label: `Delete ${noun.toLowerCase()}`, icon: 'trash', danger: true, onSelect: () => onRemove(index) },
    ]} />
  )
}

let structure = 0
let pending: (() => void) | undefined
let ours: unknown = null
const endUndo = () => {
  structure += 1
  pending?.()
  pending = undefined
}
const sameRows = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

type RowFieldBase = {
  id: string
  label: string
  placeholder?: string
}

export type RowField<R> =
  | RowFieldBase & { number?: false; get: (row: R) => string; set: (row: R, value: string) => R }
  | RowFieldBase & { number: true; get: (row: R) => number; set: (row: R, value: number) => R }

type Props<R> = {
  rows: R[]
  fields: RowField<R>[]
  onChange: (rows: R[]) => void
  blank: () => R
  noun: string
  max: number
  label: string
  locale: string
}

export function DataRows<R>({ rows, fields, onChange, blank, noun, max, label, locale }: Props<R>) {
  const list = useRef<HTMLDivElement>(null)
  const latest = useRef(rows)
  useLayoutEffect(() => {
    if (rows !== latest.current && !sameRows(rows, ours)) endUndo()
    latest.current = rows
  })
  useLayoutEffect(() => endUndo, [])
  const hint = useId()
  const amounts = fields.flatMap(f => (f.number ? rows.map(row => numberText(f.get(row), locale)) : []))
  const first = fields[0]!.id
  const save = (next: R[]) => {
    ours = next
    onChange(next)
  }
  const reshape = (next: R[]) => {
    endUndo()
    save(next)
  }
  const add = (at: number) => {
    if (rows.length >= max) return
    reshape(withRowAt(rows, at, blank()))
    focusLater(list, fieldAt(at, first))
  }
  const move = (from: number, to: number, field = first) => {
    if (to < 0 || to >= rows.length) return
    reshape(movedRow(rows, from, to))
    focusLater(list, fieldAt(to, field))
  }
  const remove = (index: number) => {
    const removed = rows[index] as R
    reshape(withoutRow(rows, index))
    focusLater(list, rows.length > 1 ? fieldAt(Math.min(index, rows.length - 2), first) : '[data-add]')
    const stamp = structure
    pending = toast(`Deleted ${noun.toLowerCase()} ${index + 1}`, { replaceKey: 'dk-rows-delete', action: 'Undo', onAction: () => stamp === structure && reshape(withRowAt(latest.current, Math.min(index, latest.current.length), removed)) })
  }
  const keyDown = (e: KeyboardEvent<HTMLInputElement>, index: number, field: string) => {
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      move(index, index + (e.key === 'ArrowUp' ? -1 : 1), field)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      add(index + 1)
    }
  }
  return (
    <div className="dk-rows" style={amountStyle(amounts)} ref={list} role="group" aria-label={label}>
      {rows.length > 0 && (
        <>
          <div className="dk-rows-head" aria-hidden="true">
            <span />
            {fields.map(f => <span key={f.id} className={f.number ? 'num' : undefined}>{f.label}</span>)}
            <span />
          </div>
          <ol className="dk-rows-list">
            {rows.map((row, i) => (
              <li key={i} className="dk-rows-row" data-row={i}>
                <span className="dk-rows-n" aria-hidden="true">{i + 1}</span>
                {fields.map(f => {
                  const shared = {
                    'data-field': f.id, 'aria-label': `${noun} ${i + 1} ${f.label.toLowerCase()}`, 'aria-describedby': hint,
                    placeholder: f.placeholder, className: f.number ? 'num' : undefined, onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => keyDown(e, i, f.id),
                  }
                  return f.number
                    ? <NumberField key={f.id} {...shared} locale={locale} value={f.get(row)} onValue={v => save(withRow(rows, i, f.set(row, v)))} />
                    : <Input key={f.id} size="sm" autoComplete="off" {...shared} value={f.get(row)} onChange={e => save(withRow(rows, i, f.set(row, e.target.value)))} />
                })}
                <RowMenu index={i} count={rows.length} noun={noun} onMove={move} onRemove={remove} />
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="dk-rows-foot">
        <Button kind="ghost" size="sm" icon="plus" data-add disabled={rows.length >= max} onClick={() => add(rows.length)}>Add {noun.toLowerCase()}</Button>
        <span id={hint} className="dk-rows-hint">Enter adds a {noun.toLowerCase()}. Alt and the up or down arrow move it.</span>
      </div>
    </div>
  )
}
