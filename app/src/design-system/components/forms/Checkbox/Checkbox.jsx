import './Checkbox.css'

export function Checkbox({ checked, onChange, label }) {
  return (
    <button role="checkbox" aria-checked={!!checked} aria-label={label} className="checkbox" onClick={e => { e.stopPropagation(); onChange(!checked) }}>
      {checked && <svg width="10" height="10" viewBox="0 0 10 10"><path pathLength="1" d="M2 5.2l2 2 4-4.4" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </button>
  )
}
