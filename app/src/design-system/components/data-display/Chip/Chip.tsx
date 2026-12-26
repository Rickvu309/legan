import { forwardRef, type ElementType, type ForwardedRef, type HTMLAttributes, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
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

export const Chip = forwardRef(function Chip({ dot, icon, children, as = 'span', className = '', ...rest }: ChipProps, ref: ForwardedRef<HTMLElement>) {
  const Tag = as
  return (
    <Tag type={Tag === 'button' ? 'button' : undefined} ref={ref} className={'chip ' + className} {...rest}>
      {dot && <span className="dot" style={{ background: dot }} />}
      {icon && <Icon name={icon} />}
      {children}
    </Tag>
  )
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
  const label = direct || labels.find(l => l.id === id)
  if (!label) return null
  return <Chip dot={label.color}>{label.name}</Chip>
}
