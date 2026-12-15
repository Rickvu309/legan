import './Toggle.css'

export function Toggle({ checked, onChange, label }) {
  return <button role="switch" aria-checked={!!checked} aria-label={label} className="toggle" onClick={() => onChange(!checked)} />
}
