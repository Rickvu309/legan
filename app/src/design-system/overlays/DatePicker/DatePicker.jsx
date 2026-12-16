import { Input } from '../../components/forms/Input/Input.jsx'
import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Popover } from '../Popover/Popover.jsx'
import './DatePicker.css'

/* ---------- DatePicker: Linear's due date picker. Type a phrase, pick a preset or a day. ---------- */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const HEAD = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const sameDay = (a, b) => !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
// Monday = 0 … Sunday = 6
const weekday = d => (d.getDay() + 6) % 7
const weekOffset = (day, start) => (weekday(day) - start + 7) % 7
const nextWeekday = (from, wd) => addDays(from, ((wd - weekday(from) + 7) % 7) || 7)
const endOfMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0)

function calendarDay(year, month, day) {
  const date = new Date(year, month, day)
  return date.getMonth() === month && date.getDate() === day ? date : null
}

export function toDate(value, today) {
  if (!value) return null
  if (value instanceof Date) return isNaN(value) ? null : startOfDay(value)
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (iso) return calendarDay(+iso[1], +iso[2] - 1, +iso[3])
  return parseDate(value, today)
}

export const formatDate = (d, today = startOfDay(new Date())) =>
  `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${d.getFullYear() !== today.getFullYear() ? ', ' + d.getFullYear() : ''}`

// Fuzzy phrases, as Linear accepts them: "tomorrow", "fri", "next monday", "24h", "in 3 days", "2w", "end of month", "dec 20", "20 dec 2027"
export function parseDate(text, today = startOfDay(new Date()), start = 0) {
  const t = String(text).trim().toLowerCase().replace(/\s+/g, ' ')
  if (!t) return null
  if (t === 'today' || t === 'tod') return today
  if (t === 'tomorrow' || t === 'tmr' || t === 'tom') return addDays(today, 1)
  if (t === 'yesterday') return addDays(today, -1)
  if (/^end of (the )?month$|^eom$/.test(t)) return endOfMonth(today)
  if (/^end of (the )?week$|^eow$/.test(t)) return addDays(today, 6 - weekOffset(today, start))
  if (t === 'next week') return nextWeekday(today, start)
  if (t === 'next month') return new Date(today.getFullYear(), today.getMonth() + 1, 1)
  let m = /^(?:in )?(\d+|a|an|one) ?(h|hrs?|hours?|d|days?|w|wks?|weeks?|m|mos?|months?)(?: from now)?$/.exec(t)
  if (m) {
    const n = /^\d+$/.test(m[1]) ? +m[1] : 1
    // a due date is a day: 24h is tomorrow, 36h the day after
    if (m[2][0] === 'h') return addDays(today, Math.max(1, Math.ceil(n / 24)))
    if (m[2][0] === 'd') return addDays(today, n)
    if (m[2][0] === 'w') return addDays(today, n * 7)
    return moveMonth(today, n)
  }
  m = /^(next |this )?([a-z]{2,})$/.exec(t)
  if (m) {
    const wd = WEEKDAYS.findIndex(w => w.startsWith(m[2]) && m[2].length >= 2)
    if (wd >= 0) {
      const d = nextWeekday(today, wd)
      // "next friday" on a Monday is the Friday of next week, as people mean it
      return m[1] === 'next ' && weekOffset(today, start) < weekOffset(d, start) ? addDays(d, 7) : d
    }
  }
  m = /^([a-z]{3,})\.? (\d{1,2})(?:,? (\d{4}))?$/.exec(t) || /^(\d{1,2}) ([a-z]{3,})\.?(?:,? (\d{4}))?$/.exec(t)
  if (m) {
    const [name, day] = /^\d/.test(m[1]) ? [m[2], +m[1]] : [m[1], +m[2]]
    const mo = MONTHS.findIndex(x => x.toLowerCase().startsWith(name))
    if (mo >= 0 && day >= 1 && day <= 31) {
      const year = m[3] ? +m[3] : today.getFullYear()
      const date = calendarDay(year, mo, day)
      return !m[3] && (!date || date < today) ? calendarDay(year + 1, mo, day) : date
    }
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t) || /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  if (m) return t.includes('/') ? calendarDay(+m[3], +m[1] - 1, +m[2]) : calendarDay(+m[1], +m[2] - 1, +m[3])
  return null
}

export const DEFAULT_PRESETS = [
  { label: 'Tomorrow', date: today => addDays(today, 1) },
  { label: 'Next Monday', date: today => nextWeekday(today, 0) },
  { label: 'In 1 week', date: today => addDays(today, 7) },
  { label: 'End of month', date: today => endOfMonth(today) },
]

function moveMonth(day, offset) {
  const start = new Date(day.getFullYear(), day.getMonth() + offset, 1)
  return addDays(start, Math.min(day.getDate(), endOfMonth(start).getDate()) - 1)
}

function Calendar({ selected, today, min, onPick, onConfirm, autoFocus, start }) {
  const valid = date => min && date < min ? min : date
  const [cursor, setCursor] = useState(() => valid(selected || today))
  const grid = useRef(null)
  const focus = useRef(autoFocus)
  useLayoutEffect(() => {
    if (!focus.current) return
    focus.current = false
    grid.current.querySelector('[tabindex="0"]')?.focus()
  }, [cursor])
  useLayoutEffect(() => {
    setCursor(current => valid(selected || current))
  }, [selected?.getTime(), min?.getTime()])

  const month = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
  const label = MONTHS[month.getMonth()] + ' ' + month.getFullYear()
  const weekdays = HEAD.map((_, i) => (i + start) % 7)
  const offset = weekOffset(month, start)
  const first = addDays(month, -offset)
  const weeks = Math.ceil((offset + endOfMonth(month).getDate()) / 7)
  const shift = n => setCursor(valid(moveMonth(cursor, n)))
  const navigate = (event, day) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const offsets = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7, Home: -weekOffset(day, start), End: 6 - weekOffset(day, start) }
    let next
    if (Object.hasOwn(offsets, event.key)) next = addDays(day, offsets[event.key])
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      next = moveMonth(day, (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1))
    } else if (event.key === 'Enter' && onConfirm) {
      event.preventDefault()
      onConfirm(day)
      return
    } else return
    event.preventDefault()
    focus.current = true
    setCursor(valid(next))
  }

  return (
    <div className="dpick-cal">
      <div className="dpick-head">
        <span className="dpick-month" aria-live="polite">{label}</span>
        <IconButton size="sm" icon="back" label="Previous month" className="dpick-nav" disabled={!!min && month <= min} onClick={() => shift(-1)} />
        <IconButton size="sm" icon="chevronRight" label="Next month" className="dpick-nav" onClick={() => shift(1)} />
      </div>
      <div className="dpick-grid" role="grid" ref={grid} aria-label={label}>
        <div role="row" className="dpick-week">
          {weekdays.map(i => <span role="columnheader" key={i} className={'dpick-wd' + (i > 4 ? ' is-weekend' : '')} aria-label={WEEKDAYS[i]}>{HEAD[i]}</span>)}
        </div>
        {Array.from({ length: weeks }, (_, week) => (
          <div role="row" key={week} className="dpick-week">
            {weekdays.map((key, index) => {
              const day = addDays(first, week * 7 + index)
              const outside = day.getMonth() !== month.getMonth()
              const chosen = sameDay(day, selected)
              return (
                <div key={key} role="gridcell" aria-selected={chosen}>
                  {!(onConfirm && outside) && (
                    <button type="button" tabIndex={sameDay(day, cursor) ? 0 : -1}
                      className={'dpick-day' + (key > 4 ? ' is-weekend' : '') + (outside ? ' is-outside' : '') +
                        (sameDay(day, today) ? ' is-today' : '') + (chosen ? ' is-selected' : '')}
                      aria-label={`${MONTHS[day.getMonth()]} ${day.getDate()}, ${day.getFullYear()}`}
                      aria-current={sameDay(day, today) ? 'date' : undefined} aria-pressed={chosen}
                      disabled={!!min && day < min}
                      onClick={() => { setCursor(day); onPick(day) }}
                      onDoubleClick={onConfirm && (() => onConfirm(day))}
                      onKeyDown={e => navigate(e, day)}>
                      {day.getDate()}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

// Commit immediately by default. An issue menu can stage a date until Set date or Enter.
export function DatePicker({
  value, onChange, presets = DEFAULT_PRESETS, minDate, onClear, inline = true, confirm = false, today: reference, weekStart = 'Monday', className = '',
}) {
  const today = toDate(reference) || startOfDay(new Date())
  const current = toDate(value, today)
  const min = toDate(minDate, today)
  const [pending, setPending] = useState(null)
  const [query, setQuery] = useState('')
  const selected = confirm && pending ? pending : current
  useLayoutEffect(() => { setPending(null) }, [current?.getTime()])
  const start = Math.max(0, WEEKDAYS.indexOf(String(weekStart).toLowerCase()))
  const guess = query ? parseDate(query, today, start) : null
  const blocked = d => !d || (!!min && d < min)
  const commit = d => {
    if (blocked(d)) return
    setQuery('')
    setPending(null)
    onChange?.(d)
  }
  const clear = () => { setQuery(''); setPending(null); onChange?.(null); onClear?.() }
  const calendar = <Calendar start={start} selected={selected} today={today} min={min} onPick={confirm ? setPending : commit}
    onConfirm={confirm ? commit : undefined} autoFocus={confirm && !inline} />

  return (
    <div className={'dpick' + (inline ? ' is-inline' : '') + (confirm ? ' is-confirm' : '') + (className ? ' ' + className : '')}>
      {confirm ? <>
        {calendar}
        <div className="dpick-foot">
          <Button kind="ghost" onClick={clear}>Clear</Button>
          <Button kind="primary" onClick={() => commit(selected)} disabled={blocked(selected)}>Set date</Button>
        </div>
      </> : <>
        <div className="dpick-field">
          <Icon name="calendar" className="dpick-field-icon" />
          <Input bare aria-label="Due date" placeholder="Try “next friday” or “in 2 weeks”…" value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commit(guess) } }} />
        </div>
        {query && (
          <button type="button" className="dpick-guess" disabled={blocked(guess)} onClick={() => commit(guess)}>
            {guess ? <><span>{formatDate(guess, today)}</span><span className="dpick-guess-meta">{WEEKDAYS[weekday(guess)].replace(/^./, c => c.toUpperCase())}</span></>
              : <span className="dpick-guess-meta">No matching date</span>}
          </button>
        )}
        {!query && presets.length > 0 && (
          <div className="dpick-presets" role="group" aria-label="Quick dates">
            {presets.map(p => {
              const d = toDate(typeof p.date === 'function' ? p.date(today) : p.date, today)
              if (!d) return null
              return (
                <button key={p.label} type="button" className={'dpick-preset' + (sameDay(d, selected) ? ' is-on' : '')}
                  disabled={blocked(d)} onClick={() => commit(d)}>
                  <span>{p.label}</span><span className="dpick-preset-meta">{formatDate(d, today)}</span>
                </button>
              )
            })}
          </div>
        )}
        {calendar}
        {selected && (
          <div className="dpick-foot">
            <span className="dpick-foot-value">Due {formatDate(selected, today)}</span>
            <Button kind="ghost" size="sm" icon="close" className="dpick-clear" onClick={clear}>Clear</Button>
          </div>
        )}
      </>}
    </div>
  )
}

export function DatePopover({ anchor, onClose, label, onChange, confirm = true, ...props }) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={confirm ? 316 : 256} label={label}>
      <DatePicker {...props} inline={false} confirm={confirm} onChange={date => {
        onChange?.(date)
        onClose()
      }} />
    </Popover>
  )
}
