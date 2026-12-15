import { forwardRef, useId, useRef, useState } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { Input } from '../Input/Input.jsx'
import './PrefixInput.css'

// Linear's URL slug field ("legan.app/ | quanvm") and inline filter ("Filter by name…").
// Controlled with value, or uncontrolled with defaultValue. onChange(value, event).
// error: true marks the field; a string also shows under it. bare: no field edge, for filters in a toolbar.
export const PrefixInput = forwardRef(function PrefixInput({
  prefix, suffix, icon, value, defaultValue = '', onChange, onClear, placeholder, clearable = false,
  disabled = false, error, size = 'md', bare = false, className = '', 'aria-label': ariaLabel, id, onKeyDown, 'aria-describedby': describedBy, 'aria-invalid': invalid, ...rest
}, ref) {
  const [inner, setInner] = useState(defaultValue)
  const controlled = value !== undefined
  const current = controlled ? value : inner
  const local = useRef(null)
  const autoId = useId()
  const errId = autoId + '-err'
  const set = (v, e) => { if (!controlled) setInner(v); onChange?.(v, e) }
  const setRef = el => { local.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }
  const clear = e => { set('', e); onClear?.(); local.current?.focus() }
  const cls = ['pinput', size, (error || invalid === true || invalid === 'true') && 'is-error', disabled && 'is-disabled', bare && 'is-bare', className].filter(Boolean).join(' ')
  return (
    <div>
      <div className={cls} onMouseDown={e => { if (e.target === e.currentTarget) { e.preventDefault(); local.current?.focus() } }}>
        {icon && <span className="pinput-icon"><Icon name={icon} /></span>}
        {prefix && <span className="pinput-prefix">{prefix}</span>}
        <Input bare
          ref={setRef} id={id} className="pinput-field" value={current} placeholder={placeholder} disabled={disabled}
          aria-label={ariaLabel} aria-invalid={error ? true : invalid}
          aria-describedby={[describedBy, typeof error === 'string' && errId].filter(Boolean).join(' ') || undefined}
          onChange={e => set(e.target.value, e)}
          onKeyDown={e => {
            onKeyDown?.(e)
            if (!e.defaultPrevented && clearable && e.key === 'Escape' && current) { e.preventDefault(); e.stopPropagation(); clear(e) }
          }}
          {...rest}
        />
        {suffix && <span className="pinput-suffix">{suffix}</span>}
        {clearable && current && !disabled && (
          <button type="button" className="pinput-clear" aria-label="Clear" onClick={clear}><Icon name="close" size={10} /></button>
        )}
      </div>
      {typeof error === 'string' && <span role="alert" id={errId} className="pinput-error">{error}</span>}
    </div>
  )
})
