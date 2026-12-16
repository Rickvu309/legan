import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { choices } from '../../../hooks/choice.js'
import './SegmentedControl.css'

// variant 'track': Linear's List | Board, one pill per option and the chosen one pressed in.
// variant 'pills': mode pills above a prompt, a white pill slides to the chosen one.
export function SegmentedControl({ options, value, onChange, label, variant = 'track', disabled, className = '' }) {
  const box = useRef(null)
  const [thumb, setThumb] = useState(null)
  const group = choices(options, value, onChange, true)
  const sliding = variant === 'pills'

  useLayoutEffect(() => {
    const root = box.current
    const active = sliding && root.querySelector('[aria-checked=true]')
    if (!active) { setThumb(null); return }
    const measure = () => {
      const x = active.offsetLeft, width = active.offsetWidth, height = active.offsetHeight
      setThumb(old => old && old.x === x && old.width === width && old.height === height
        ? old : { x, width, height, animate: !!old })
    }
    measure()
    // Container queries can change padding or gaps without changing a label's content box.
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    for (const button of root.querySelectorAll('button')) observer.observe(button, { box: 'border-box' })
    return () => observer.disconnect()
  }, [value, options.length, sliding])

  return (
    <div ref={box} role="radiogroup" aria-label={label} className={`segmented ${sliding ? 'segmented-pills' : ''} ${className}`}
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
