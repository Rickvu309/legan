import './Collapse.css'

export function Collapse({ open, children }) {
  return <div className="collapse" data-open={open || undefined} inert={!open || undefined}><div>{children}</div></div>
}
