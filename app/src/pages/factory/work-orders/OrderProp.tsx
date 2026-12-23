import type { ComponentProps } from 'react'
import { PropertyRow } from '../../../design-system/index.ts'
import './order-sheet.css'

export function OrderProp(props: ComponentProps<typeof PropertyRow>) {
  return (
    <div className="wo-prop">
      <span className="wo-prop-label" aria-hidden="true">{props.label}</span>
      <PropertyRow {...props} />
    </div>
  )
}
