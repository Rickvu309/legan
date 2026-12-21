import { useRef, type ReactNode } from 'react'
import './Collapse.css'

export interface CollapseProps {
  open: boolean
  children?: ReactNode
}

export function Collapse({ open, children }: CollapseProps) {
  const first = useRef(open)
  const moved = useRef(false)
  if (open !== first.current) moved.current = true
  return <div className="collapse" data-open={open || undefined} data-at-rest={(open && !moved.current) || undefined} inert={!open || undefined}><div>{children}</div></div>
}
