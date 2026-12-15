import { forwardRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { useDesignSystem } from '../../../provider/DesignSystemProvider.jsx'
import './Chip.css'

export const Chip = forwardRef(function Chip({ dot, icon, children, as = 'span', className = '', ...rest }, ref) {
  const Tag = as
  return (
    <Tag type={Tag === 'button' ? 'button' : undefined} ref={ref} className={'chip ' + className} {...rest}>
      {dot && <span className="dot" style={{ background: dot }} />}
      {icon && <Icon name={icon} />}
      {children}
    </Tag>
  )
})

export function LabelChip({ id, label: direct }) {
  const { labels } = useDesignSystem()
  const label = direct || labels.find(l => l.id === id)
  if (!label) return null
  return <Chip dot={label.color}>{label.name}</Chip>
}
