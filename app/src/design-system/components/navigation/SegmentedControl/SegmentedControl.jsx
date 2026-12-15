import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { choices } from '../../../hooks/choice.js'
import './SegmentedControl.css'

export function SegmentedControl({ options, value, onChange, label, variant = 'track', disabled, className = '' }) {
  const box = useRef(null)
  const [thumb, setThumb] = useState(null)
  const group = choices(options, value, onChange, true)

  useLayoutEffect(() => {
    const root = box.current
    const active = root.querySelector('[aria-checked=true]')
    if (!active) { setThumb(null); return }
    const measure = () => {
      const x = active.offsetLeft, width = active.offsetWidth, height = active.offsetHeight
      setThumb(old => old && old.x === x && old.width === width && old.height === height
        ? old : { x, width, height, animate: !!old })
    }
    measure()
    // Label, font and viewport changes can move the active segment without changing its value.
    const observer = new ResizeObserver(measure)
    for (const button of root.querySelectorAll('button')) observer.observe(button)
    return () => observer.disconnect()
  }, [value, options.length, variant])

  return (
    <div ref={box} role="radiogroup" aria-label={label} className={`segmented ${variant === 'pills' ? 'segmented-pills' : ''} ${className}`}
      onKeyDown={group.onKeyDown}>
      {thumb && <span aria-hidden="true" className={'segment-thumb' + (thumb.animate ? ' moving' : '')}
        style={{ transform: `translateX(${thumb.x}px)`, width: thumb.width, height: thumb.height }} />}
      {group.options.map(o => (
        <button key={o.id} {...group.propsFor(o)} disabled={disabled || o.disabled} role="radio"
          aria-checked={o.id === value} data-id={o.id} className="segment">
          {o.icon && <Icon name={o.icon} />}{o.label ?? o.id}
        </button>
      ))}
    </div>
  )
}
