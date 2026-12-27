import { Children, forwardRef, useRef, type ElementType, type ForwardedRef, type HTMLAttributes, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { isCut } from '../../../hooks/useCut.ts'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
import { useDesignSystem } from '../../../provider/DesignSystemProvider.tsx'
import './Chip.css'

export interface ChipProps extends HTMLAttributes<HTMLElement> {
  dot?: string
  icon?: string
  as?: ElementType
  href?: string
  children?: ReactNode
  className?: string
}

const isText = (children: ReactNode) => {
  const parts = Children.toArray(children)
  return parts.length > 0 && parts.every(part => typeof part === 'string' || typeof part === 'number')
}

export const Chip = forwardRef(function Chip({ dot, icon, children, as = 'span', className = '', ...rest }: ChipProps, ref: ForwardedRef<HTMLElement>) {
  const Tag = as
  const labelRef = useRef<HTMLSpanElement>(null)
  const text = isText(children)
  const chip = (
    <Tag type={Tag === 'button' ? 'button' : undefined} ref={ref} className={'chip ' + className} {...rest}>
      {dot && <span className="dot" style={{ background: dot }} />}
      {icon && <Icon name={icon} />}
      {text ? <span ref={labelRef} className="chip-label">{children}</span> : children}
    </Tag>
  )
  return text && Tag !== 'span' ? <Tooltip label={() => labelRef.current && isCut(labelRef.current) ? children : ''}>{chip}</Tooltip> : chip
})

export interface ChipLabel {
  id?: string
  name?: string
  color?: string
}

export interface LabelChipProps {
  id?: string
  label?: ChipLabel
}

export function LabelChip({ id, label: direct }: LabelChipProps) {
  const { labels } = useDesignSystem()
  const nameRef = useRef<HTMLSpanElement>(null)
  const label = direct || labels.find(l => l.id === id)
  if (!label) return null
  return (
    <Chip dot={label.color}>
      <Tooltip label={() => nameRef.current && isCut(nameRef.current) ? label.name : ''}>
        <span ref={nameRef} className="chip-label">{label.name}</span>
      </Tooltip>
    </Chip>
  )
}
