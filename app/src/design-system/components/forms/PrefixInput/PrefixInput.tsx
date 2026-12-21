import { forwardRef, useId, useRef, useState, type AriaAttributes, type ChangeEvent, type ForwardedRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { Input, type InputProps } from '../Input/Input.tsx'
import './PrefixInput.css'

export type PrefixInputChangeEvent = ChangeEvent<HTMLInputElement> | KeyboardEvent<HTMLInputElement> | MouseEvent<HTMLButtonElement>

export interface PrefixInputProps extends Omit<InputProps, 'prefix' | 'value' | 'defaultValue' | 'onChange' | 'size' | 'bare'> {
  prefix?: ReactNode
  suffix?: ReactNode
  icon?: string
  value?: string
  defaultValue?: string
  onChange?: (value: string, event: PrefixInputChangeEvent) => void
  onClear?: () => void
  placeholder?: string
  clearable?: boolean
  disabled?: boolean
  error?: ReactNode
  size?: 'sm' | 'md' | 'lg'
  bare?: boolean
  className?: string
  'aria-label'?: string
  id?: string
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  'aria-describedby'?: string
  'aria-invalid'?: AriaAttributes['aria-invalid']
}

export const PrefixInput = forwardRef(function PrefixInput({
  prefix, suffix, icon, value, defaultValue = '', onChange, onClear, placeholder, clearable = false,
  disabled = false, error, size = 'md', bare = false, className = '', 'aria-label': ariaLabel, id, onKeyDown, 'aria-describedby': describedBy, 'aria-invalid': invalid, ...rest
}: PrefixInputProps, ref: ForwardedRef<HTMLInputElement>) {
  const [inner, setInner] = useState(defaultValue)
  const controlled = value !== undefined
  const current = controlled ? value : inner
  const local = useRef<HTMLInputElement | null>(null)
  const autoId = useId()
  const errId = autoId + '-err'
  const message = error === true ? null : error || null
  const set = (v: string, e: PrefixInputChangeEvent) => { if (!controlled) setInner(v); onChange?.(v, e) }
  const setRef = (el: HTMLInputElement | null) => { local.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }
  const clear = (e: KeyboardEvent<HTMLInputElement> | MouseEvent<HTMLButtonElement>) => { set('', e); onClear?.(); local.current?.focus() }
  const cls = ['pinput', size, (error || invalid === true || invalid === 'true') && 'is-error', disabled && 'is-disabled', bare && 'is-bare', className].filter(Boolean).join(' ')
  return (
    <div>
      <div className={cls} onMouseDown={e => { if (e.target === e.currentTarget) { e.preventDefault(); local.current?.focus() } }}>
        {icon && <span className="pinput-icon"><Icon name={icon} /></span>}
        {prefix && <span className="pinput-prefix">{prefix}</span>}
        <Input bare
          ref={setRef} id={id} className="pinput-field" value={current} placeholder={placeholder} disabled={disabled}
          aria-label={ariaLabel} aria-invalid={error ? true : invalid}
          aria-describedby={[describedBy, message && errId].filter(Boolean).join(' ') || undefined}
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
      {message && <span role="alert" id={errId} className="pinput-error">{message}</span>}
    </div>
  )
})
