import { useRef, useState } from 'react'
import { SegmentedControl } from '../../navigation/SegmentedControl/SegmentedControl.jsx'
import { IconButton } from '../../actions/IconButton/IconButton.jsx'
import { Textarea } from '../Input/Input.jsx'
import './Composer.css'

export function Composer({
  variant = 'prompt', value, defaultValue = '', onChange, onSubmit, placeholder,
  modes, mode, onModeChange, modeTools, leading, footerLeft, footerRight, submitLabel = 'Send',
  disabled = false, submitting = false, allowEmpty = false, rows, className = '',
}) {
  const controlled = value !== undefined
  const [own, setOwn] = useState(defaultValue)
  const text = controlled ? value : own
  const [ownMode, setOwnMode] = useState(mode ?? modes?.[0]?.id)
  const currentMode = mode ?? ownMode
  const area = useRef(null)
  const inline = variant === 'comment' || variant === 'reply'
  const minRows = rows ?? (inline ? 1 : 2)

  const set = v => { if (!controlled) setOwn(v); onChange?.(v) }
  const canSend = !disabled && !submitting && (allowEmpty || text.trim().length > 0)
  const submit = () => {
    if (!canSend) return
    onSubmit?.(text, { mode: currentMode })
    if (!controlled) setOwn('')
  }
  const pickMode = id => { if (mode === undefined) setOwnMode(id); onModeChange?.(id) }
  const left = footerLeft && <div className="composer-left">{footerLeft}</div>

  return (
    <div className={`composer ${variant} ${className}`} data-disabled={disabled || undefined}>
      {modes?.length > 0 && (
        <div className="composer-modes-row">
          <SegmentedControl options={modes} value={currentMode} onChange={pickMode} label="Mode"
            variant="pills" className="composer-modes" disabled={disabled} />
          {modeTools && <><span className="composer-modes-divider" aria-hidden="true" />{modeTools}</>}
        </div>
      )}
      <div className="composer-card" onMouseDown={e => { if (e.target === e.currentTarget) { e.preventDefault(); area.current?.focus() } }}>
        {leading && inline && <span className="composer-lead">{leading}</span>}
        <Textarea bare autoSize ref={area} className="composer-input" rows={minRows} value={text} placeholder={placeholder}
          aria-label={placeholder || 'Message'} disabled={disabled}
          onChange={e => set(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit() }
            else if (e.key === 'Escape' && inline) e.currentTarget.blur()
          }} />
        {inline && left}
        <div className="composer-foot">
          {!inline && left}
          <div className="composer-right">
            {footerRight}
            <IconButton icon="send" label={submitLabel} keys="⌘ ↵" kind="secondary" size={inline ? 'sm' : 'md'}
              className="composer-send" disabled={!canSend} aria-busy={submitting || undefined} onClick={submit} />
          </div>
        </div>
      </div>
    </div>
  )
}
