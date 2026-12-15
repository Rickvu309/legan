import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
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
const nextWeekday = (from, wd) => addDays(from, ((wd - weekday(from) + 7) % 7) || 7)
const endOfMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0)

export function toDate(value) {
  if (!value) return null
  if (value instanceof Date) return isNaN(value) ? null : startOfDay(value)
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3])
  return parseDate(value)
}

export const formatDate = (d, today = startOfDay(new Date())) =>
  `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${d.getFullYear() !== today.getFullYear() ? ', ' + d.getFullYear() : ''}`

// Fuzzy phrases, as Linear accepts them: "tomorrow", "fri", "next monday", "in 3 days", "2w", "end of month", "dec 20", "20 dec 2027"
export function parseDate(text, today = startOfDay(new Date())) {
  const t = String(text).trim().toLowerCase().replace(/\s+/g, ' ')
  if (!t) return null
  if (t === 'today' || t === 'tod') return today
  if (t === 'tomorrow' || t === 'tmr' || t === 'tom') return addDays(today, 1)
  if (t === 'yesterday') return addDays(today, -1)
  if (/^end of (the )?month$|^eom$/.test(t)) return endOfMonth(today)
  if (/^end of (the )?week$|^eow$/.test(t)) return addDays(today, 6 - weekday(today))
  if (t === 'next week') return nextWeekday(today, 0)
  if (t === 'next month') return new Date(today.getFullYear(), today.getMonth() + 1, 1)
  let m = /^(?:in )?(\d+|a|an|one) ?(d|days?|w|wks?|weeks?|m|mos?|months?)(?: from now)?$/.exec(t)
  if (m) {
    const n = /^\d+$/.test(m[1]) ? +m[1] : 1
    if (m[2][0] === 'd') return addDays(today, n)
    if (m[2][0] === 'w') return addDays(today, n * 7)
    return new Date(today.getFullYear(), today.getMonth() + n, today.getDate())
  }
  m = /^(next |this )?([a-z]{2,})$/.exec(t)
  if (m) {
    const wd = WEEKDAYS.findIndex(w => w.startsWith(m[2]) && m[2].length >= 2)
    if (wd >= 0) {
      const d = nextWeekday(today, wd)
      // "next friday" on a Monday is the Friday of next week, as people mean it
      return m[1] === 'next ' && weekday(today) < wd ? addDays(d, 7) : d
    }
  }
  m = /^([a-z]{3,})\.? (\d{1,2})(?:,? (\d{4}))?$/.exec(t) || /^(\d{1,2}) ([a-z]{3,})\.?(?:,? (\d{4}))?$/.exec(t)
  if (m) {
    const [name, day] = /^\d/.test(m[1]) ? [m[2], +m[1]] : [m[1], +m[2]]
    const mo = MONTHS.findIndex(x => x.toLowerCase().startsWith(name))
    if (mo >= 0 && day >= 1 && day <= 31) {
      let d = new Date(m[3] ? +m[3] : today.getFullYear(), mo, day)
      if (!m[3] && d < today) d = new Date(today.getFullYear() + 1, mo, day)
      return d
    }
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t) || /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  if (m) return t.includes('/') ? new Date(+m[3], +m[1] - 1, +m[2]) : new Date(+m[1], +m[2] - 1, +m[3])
  return null
}

export const DEFAULT_PRESETS = [
  { label: 'Tomorrow', date: today => addDays(today, 1) },
  { label: 'Next Monday', date: today => nextWeekday(today, 0) },
  { label: 'In 1 week', date: today => addDays(today, 7) },
  { label: 'End of month', date: today => endOfMonth(today) },
]

// value: Date | 'YYYY-MM-DD' | phrase | null. onChange(Date | null). presets: [{ label, date: today => Date }].
// inline: true draws its own card; false leaves the frame to a Popover around it.
export function DatePicker({ value, onChange, presets = DEFAULT_PRESETS, minDate, onClear, inline = true, className = '' }) {
  const today = startOfDay(new Date())
  const selected = useMemo(() => toDate(value), [value instanceof Date ? value.getTime() : value]) // eslint-disable-line
  const min = useMemo(() => toDate(minDate), [minDate instanceof Date ? minDate.getTime() : minDate]) // eslint-disable-line
  const [month, setMonth] = useState(() => { const d = selected || today; return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [query, setQuery] = useState('')
  useEffect(() => { if (selected) setMonth(new Date(selected.getFullYear(), selected.getMonth(), 1)) }, [selected?.getTime()]) // eslint-disable-line

  const guess = query ? parseDate(query, today) : null
  const blocked = d => !!min && d < min
  const pick = d => { if (!d || blocked(d)) return; setQuery(''); onChange?.(d) }
  const clear = () => { setQuery(''); onChange?.(null); onClear?.() }

  const first = addDays(month, -weekday(month))
  const weeks = Math.ceil((weekday(month) + endOfMonth(month).getDate()) / 7)
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i))
  const shift = n => setMonth(m => new Date(m.getFullYear(), m.getMonth() + n, 1))

  return (
    <div className={'dpick' + (inline ? ' is-inline' : '') + (className ? ' ' + className : '')}>
      <div className="dpick-field">
        <Icon name="calendar" className="dpick-field-icon" />
        <input aria-label="Due date" placeholder="Try “next friday” or “in 2 weeks”…" value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && guess) { e.preventDefault(); pick(guess) } }} />
      </div>
      {query && (
        <button type="button" className="dpick-guess" disabled={!guess || blocked(guess)} onClick={() => pick(guess)}>
          {guess ? <><span>{formatDate(guess, today)}</span><span className="dpick-guess-meta">{WEEKDAYS[weekday(guess)].replace(/^./, c => c.toUpperCase())}</span></> : <span className="dpick-guess-meta">No matching date</span>}
        </button>
      )}
      {!query && presets.length > 0 && (
        <div className="dpick-presets" role="group" aria-label="Quick dates">
          {presets.map(p => {
            const d = startOfDay(typeof p.date === 'function' ? p.date(today) : toDate(p.date))
            return (
              <button key={p.label} type="button" className={'dpick-preset' + (sameDay(d, selected) ? ' is-on' : '')}
                disabled={blocked(d)} onClick={() => pick(d)}>
                <span>{p.label}</span><span className="dpick-preset-meta">{formatDate(d, today)}</span>
              </button>
            )
          })}
        </div>
      )}
      <div className="dpick-cal">
        <div className="dpick-head">
          <span className="dpick-month" aria-live="polite">{MONTHS[month.getMonth()]} {month.getFullYear()}</span>
          <IconButton size="sm" icon="back" label="Previous month" className="dpick-nav" onClick={() => shift(-1)} />
          <IconButton size="sm" icon="chevronRight" label="Next month" className="dpick-nav" onClick={() => shift(1)} />
        </div>
        <div className="dpick-grid" role="grid" aria-label={`${MONTHS[month.getMonth()]} ${month.getFullYear()}`}>
          {HEAD.map((h, i) => <span key={h} className={'dpick-wd' + (i > 4 ? ' is-weekend' : '')} aria-hidden="true">{h}</span>)}
          {days.map(d => (
            <button key={d.getTime()} type="button"
              className={'dpick-day' + (weekday(d) > 4 ? ' is-weekend' : '') + (d.getMonth() !== month.getMonth() ? ' is-outside' : '') +
                (sameDay(d, today) ? ' is-today' : '') + (sameDay(d, selected) ? ' is-selected' : '')}
              aria-label={`${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`} aria-pressed={sameDay(d, selected)}
              disabled={blocked(d)} onClick={() => pick(d)}>
              {d.getDate()}
            </button>
          ))}
        </div>
      </div>
      {selected && (
        <div className="dpick-foot">
          <span className="dpick-foot-value">Due {formatDate(selected, today)}</span>
          <Button kind="ghost" size="sm" icon="close" className="dpick-clear" onClick={clear}>Clear</Button>
        </div>
      )}
    </div>
  )
}
