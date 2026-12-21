import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
import { choices, type ChoiceOption } from '../../../hooks/choice.ts'
import './SegmentedControl.css'

export type SegmentedControlVariant = 'track' | 'pills' | 'inset'

export interface SegmentOption extends ChoiceOption {
  id: string
  label?: ReactNode
  icon?: string
  tip?: ReactNode
  disabled?: boolean
}

export interface SegmentedControlProps {
  options: readonly (SegmentOption | string)[]
  value?: string
  onChange?: (id: string) => void
  label?: string
  id?: string
  'aria-labelledby'?: string
  variant?: SegmentedControlVariant
  fill?: boolean
  iconOnly?: boolean
  disabled?: boolean
  className?: string
}

interface Thumb {
  x: number
  width: number
  height: number
  animate: boolean
}

export function SegmentedControl({ options, value, onChange, label, id, 'aria-labelledby': labelledBy, variant = 'track', fill = false, iconOnly = false, disabled, className = '' }: SegmentedControlProps) {
  const box = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<Thumb | null>(null)
  const group = choices(options, value, onChange, true)
  const sliding = variant === 'pills' || variant === 'inset'

  useLayoutEffect(() => {
    const root = box.current!
    const active = sliding && root.querySelector<HTMLElement>('[aria-checked=true]')
    if (!active) { setThumb(null); return }
    const measure = () => {
      const x = active.offsetLeft, width = active.offsetWidth, height = active.offsetHeight
      setThumb(old => old && old.x === x && old.width === width && old.height === height
        ? old : { x, width, height, animate: !!old })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    for (const button of root.querySelectorAll('button')) observer.observe(button, { box: 'border-box' })
    return () => observer.disconnect()
  }, [value, options.length, sliding])

  return (
    <div ref={box} id={id} role="radiogroup" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label} className={['segmented', sliding && 'segmented-pills', variant === 'inset' && 'segmented-inset', fill && 'segmented-fill', iconOnly && 'segmented-icons', className].filter(Boolean).join(' ')}
      onKeyDown={group.onKeyDown}>
      {thumb && <span aria-hidden="true" className={'segment-thumb' + (thumb.animate ? ' moving' : '')}
        style={{ transform: `translateX(${thumb.x}px)`, width: thumb.width, height: thumb.height }} />}
      {group.options.map(o => (
        <Tooltip key={o.id} label={o.tip || (iconOnly ? (o.label ?? o.id) : '')}>
          <button {...group.propsFor(o)} disabled={disabled || o.disabled} role="radio"
            aria-checked={o.id === value} data-id={o.id} className="segment">
            {o.icon && <Icon name={o.icon} />}<span className={iconOnly ? 'segment-label sr-only' : 'segment-label'}>{o.label ?? o.id}</span>
          </button>
        </Tooltip>
      ))}
    </div>
  )
}
