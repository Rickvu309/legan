import './Checkbox.css'

export function Checkbox({ checked, onChange, label, className = '', ...props }) {
  return (
    <button type="button" role="checkbox" aria-checked={!!checked} aria-label={label} className={'checkbox ' + className}
      {...props} onClick={event => { event.stopPropagation(); onChange?.(!checked, event) }}>
      {checked && <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><path pathLength="1" d="M2 5.2l2 2 4-4.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </button>
  )
}
