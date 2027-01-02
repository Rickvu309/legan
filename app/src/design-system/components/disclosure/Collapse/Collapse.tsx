import type { ReactNode } from 'react'
import './Collapse.css'

export interface CollapseProps {
  open: boolean
  children?: ReactNode
}

export function Collapse({ open, children }: CollapseProps) {
  return <div className="collapse" data-open={open || undefined} inert={!open || undefined}><div>{children}</div></div>
}
