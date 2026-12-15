import { forwardRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { useStore } from '../../../../lib/store.js'
import './Chip.css'

export const Chip = forwardRef(function Chip({ dot, icon, children, as = 'span', className = '', ...rest }, ref) {
  const Tag = as
  return (
    <Tag ref={ref} className={'chip ' + className} {...rest}>
      {dot && <span className="dot" style={{ background: dot }} />}
      {icon && <Icon name={icon} />}
      {children}
    </Tag>
  )
})

export function LabelChip({ id }) {
  const label = useStore(s => s.labels).find(l => l.id === id)
  if (!label) return null
  return <Chip dot={label.color}>{label.name}</Chip>
}
