import { useRef, useState } from 'react'
import { SegmentedControl } from '../../navigation/SegmentedControl/SegmentedControl.jsx'
import { IconButton } from '../../actions/IconButton/IconButton.jsx'
import { Textarea } from '../Input/Input.jsx'
import './Composer.css'

// A raised writing card with a growing text area and a round send button, like Linear's Workbench prompt and issue comment box.
// variant: 'prompt' (mode pills above, roomy) or 'comment' (compact). ⌘↵ or Ctrl+↵ submits.
// modes: [{ id, label, icon }] shown as pills above a prompt. modeTools: controls after the pills, past a divider,
// such as where the prompt runs.
export function Composer({
  variant = 'prompt', value, defaultValue = '', onChange, onSubmit, placeholder,
  modes, mode, onModeChange, modeTools, footerLeft, footerRight, submitLabel = 'Send',
  disabled = false, submitting = false, rows, className = '',
}) {
  const controlled = value !== undefined
  const [own, setOwn] = useState(defaultValue)
  const text = controlled ? value : own
  const [ownMode, setOwnMode] = useState(mode ?? modes?.[0]?.id)
  const currentMode = mode ?? ownMode
  const area = useRef(null)
  const minRows = rows ?? (variant === 'comment' ? 1 : 2)

  const set = v => { if (!controlled) setOwn(v); onChange?.(v) }
  const canSend = !disabled && !submitting && text.trim().length > 0
  const submit = () => {
    if (!canSend) return
    onSubmit?.(text, { mode: currentMode })
    if (!controlled) setOwn('')
  }
  const pickMode = id => { if (mode === undefined) setOwnMode(id); onModeChange?.(id) }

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
        <Textarea bare autoSize ref={area} className="composer-input" rows={minRows} value={text} placeholder={placeholder}
          aria-label={placeholder || 'Message'} disabled={disabled}
          onChange={e => set(e.target.value)}
          onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit() } }} />
        <div className="composer-foot">
          {footerLeft && <div className="composer-left">{footerLeft}</div>}
          <div className="composer-right">
            {footerRight}
            <IconButton icon="send" label={submitLabel} keys="⌘ ↵" kind="secondary" size={variant === 'comment' ? 'sm' : 'md'}
              className="composer-send" disabled={!canSend} aria-busy={submitting || undefined} onClick={submit} />
          </div>
        </div>
      </div>
    </div>
  )
}
