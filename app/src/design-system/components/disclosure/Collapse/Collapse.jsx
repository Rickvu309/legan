import './Collapse.css'

// Disclosure body: keeps children mounted and animates the height open and closed.
export function Collapse({ open, children }) {
  return <div className="collapse" data-open={open || undefined} inert={!open || undefined}><div>{children}</div></div>
}
