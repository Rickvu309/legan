import { useRef } from 'react'
import './Collapse.css'

export function Collapse({ open, children }) {
  const first = useRef(open)
  const moved = useRef(false)
  if (open !== first.current) moved.current = true
  return <div className="collapse" data-open={open || undefined} data-at-rest={(open && !moved.current) || undefined} inert={!open || undefined}><div>{children}</div></div>
}
