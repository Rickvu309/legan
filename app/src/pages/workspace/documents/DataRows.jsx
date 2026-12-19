import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ActionMenu, Button, Input, toast } from '../../../design-system'
import { movedRow, numberFrom, numberText, withoutRow, withRow, withRowAt } from './rowEdits.js'
import './DataRows.css'

const focusLater = (list, selector) => requestAnimationFrame(() => list.current?.querySelector(selector)?.focus())
const fieldAt = (row, field) => `[data-row="${row}"] [data-field="${field}"]`

export function NumberField({ value, onValue, locale, ...props }) {
  const [draft, setDraft] = useState(null)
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

function RowMenu({ index, count, noun, onMove, onRemove }) {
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
let pending
let ours = null
const endUndo = () => {
  structure += 1
  pending?.()
  pending = undefined
}
const sameRows = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)

export function DataRows({ rows, fields, onChange, blank, noun, max, label, locale }) {
  const list = useRef(null)
  const latest = useRef(rows)
  useLayoutEffect(() => {
    if (rows !== latest.current && !sameRows(rows, ours)) endUndo()
    latest.current = rows
  })
  useLayoutEffect(() => endUndo, [])
  const hint = useId()
  const first = fields[0].id
  const save = next => {
    ours = next
    onChange(next)
  }
  const reshape = next => {
    endUndo()
    save(next)
  }
  const add = at => {
    if (rows.length >= max) return
    reshape(withRowAt(rows, at, blank()))
    focusLater(list, fieldAt(at, first))
  }
  const move = (from, to, field = first) => {
    if (to < 0 || to >= rows.length) return
    reshape(movedRow(rows, from, to))
    focusLater(list, fieldAt(to, field))
  }
  const remove = index => {
    const removed = rows[index]
    reshape(withoutRow(rows, index))
    focusLater(list, rows.length > 1 ? fieldAt(Math.min(index, rows.length - 2), first) : '[data-add]')
    const stamp = structure
    pending = toast(`Deleted ${noun.toLowerCase()} ${index + 1}`, { replaceKey: 'dk-rows-delete', action: 'Undo', onAction: () => stamp === structure && reshape(withRowAt(latest.current, Math.min(index, latest.current.length), removed)) })
  }
  const keyDown = (e, index, field) => {
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      move(index, index + (e.key === 'ArrowUp' ? -1 : 1), field)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      add(index + 1)
    }
  }
  return (
    <div className="dk-rows" ref={list} role="group" aria-label={label}>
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
                    placeholder: f.placeholder, className: f.number ? 'num' : undefined, onKeyDown: e => keyDown(e, i, f.id),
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
