import { useRef } from 'react'
import './SegmentedControl.css'

// Two or three views of the same thing, like Reading and Layout. Arrow keys move between options.
export function SegmentedControl({ options, value, onChange, label, className = '' }) {
  const box = useRef(null)
  const ids = options.map(o => o.id ?? o)
  const onKey = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = ids[(ids.indexOf(value) + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length]
    onChange(next)
    box.current?.querySelector(`[data-id="${next}"]`)?.focus()
  }
  return (
    <div ref={box} role="radiogroup" aria-label={label} className={'segmented ' + className} onKeyDown={onKey}>
      {options.map(o => {
        const id = o.id ?? o
        const on = id === value
        return (
          <button key={id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-id={id} className="segment" onClick={() => onChange(id)}>
            {o.label ?? o}
          </button>
        )
      })}
    </div>
  )
}
