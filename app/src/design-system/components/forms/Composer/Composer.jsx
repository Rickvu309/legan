import { useRef, useState } from 'react'
import { SegmentedControl } from '../../navigation/SegmentedControl/SegmentedControl.jsx'
import { IconButton } from '../../actions/IconButton/IconButton.jsx'
import { Textarea } from '../Input/Input.jsx'
import './Composer.css'

// A raised writing card with a growing text area and a round send button, like Linear's Workbench prompt and issue comment box.
// variant: 'prompt' (mode pills above, roomy), 'comment' (Linear's one-line comment box that grows as you write)
// or 'reply' (the same line, borderless, for the foot of a comment card). ⌘↵ or Ctrl+↵ submits.
// modes: [{ id, label, icon }] shown as pills above a prompt. modeTools: controls after the pills, past a divider,
// such as where the prompt runs. leading: an avatar before the text (comment and reply).
export function Composer({
  variant = 'prompt', value, defaultValue = '', onChange, onSubmit, placeholder,
  modes, mode, onModeChange, modeTools, leading, footerLeft, footerRight, submitLabel = 'Send',
  disabled = false, submitting = false, rows, className = '',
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
  const canSend = !disabled && !submitting && text.trim().length > 0
  const submit = () => {
    if (!canSend) return
    onSubmit?.(text, { mode: currentMode })
    if (!controlled) setOwn('')
  }
  const pickMode = id => { if (mode === undefined) setOwnMode(id); onModeChange?.(id) }
  // The one-line boxes keep the send row beside the text, so attachments wrap onto a row of their own.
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
            // Linear: Escape leaves a comment or reply box and keeps what you typed.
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
