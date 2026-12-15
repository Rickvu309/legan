import { useLayoutEffect, useRef, useState } from 'react'
import './SegmentedControl.css'

// Two or three views of the same thing, like Reading and Layout. Arrow keys move between options.
// Active indicator glides smoothly with a zero-bounce Linear ease-out pill, skipped on keyboard/reduced motion.
export function SegmentedControl({ options, value, onChange, label, className = '' }) {
  const box = useRef(null)
  const mounted = useRef(false)
  const [thumb, setThumb] = useState(null)
  const ids = options.map(o => o.id ?? o)

  useLayoutEffect(() => {
    const root = box.current
    const active = root?.querySelector('[aria-checked=true]')
    if (!active) { setThumb(null); return }
    setThumb({ x: active.offsetLeft - 1, w: active.offsetWidth, animate: mounted.current })
    mounted.current = true
  }, [value, options.length])

  const onKey = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = ids[(ids.indexOf(value) + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length]
    onChange(next)
    box.current?.querySelector(`[data-id="${next}"]`)?.focus()
  }
  return (
    <div ref={box} role="radiogroup" aria-label={label} className={'segmented ' + className} onKeyDown={onKey}>
      {thumb && (
        <span
          aria-hidden="true"
          className={'segment-thumb' + (thumb.animate ? ' moving' : '')}
          style={{ transform: `translateX(${thumb.x}px)`, width: thumb.w }}
        />
      )}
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
