import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { IconButton } from '../../actions/IconButton/IconButton.jsx'
import './Composer.css'

const LINE = 20

// A raised writing card with a growing text area and a round send button, like Linear's Workbench prompt and issue comment box.
// variant: 'prompt' (mode pills above, roomy) or 'comment' (compact). ⌘↵ or Ctrl+↵ submits.
// modes: [{ id, label, icon }] shown as pills above a prompt.
export function Composer({
  variant = 'prompt', value, defaultValue = '', onChange, onSubmit, placeholder,
  modes, mode, onModeChange, footerLeft, footerRight, submitLabel = 'Send',
  disabled = false, submitting = false, rows, className = '',
}) {
  const controlled = value !== undefined
  const [own, setOwn] = useState(defaultValue)
  const text = controlled ? value : own
  const [ownMode, setOwnMode] = useState(mode ?? modes?.[0]?.id)
  const currentMode = mode ?? ownMode
  const area = useRef(null)
  const modesRef = useRef(null)
  const modesMounted = useRef(false)
  const [modeThumb, setModeThumb] = useState(null)
  const minRows = rows ?? (variant === 'comment' ? 1 : 2)

  useLayoutEffect(() => {
    const active = modesRef.current?.querySelector('[aria-checked=true]')
    if (!active) { setModeThumb(null); return }
    setModeThumb({ x: active.offsetLeft, w: active.offsetWidth, animate: modesMounted.current })
    modesMounted.current = true
  }, [currentMode, modes?.length])

  // grow with the text, up to 12 lines, then scroll
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(Math.max(el.scrollHeight, minRows * LINE), 12 * LINE) + 'px'
  }, [text, minRows])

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
        <div ref={modesRef} className="composer-modes" role="radiogroup" aria-label="Mode">
          {modeThumb && (
            <span
              aria-hidden="true"
              className={'composer-mode-thumb' + (modeThumb.animate ? ' moving' : '')}
              style={{ transform: `translateX(${modeThumb.x}px)`, width: modeThumb.w }}
            />
          )}
          {modes.map(m => (
            <button key={m.id} type="button" role="radio" aria-checked={m.id === currentMode}
              className="composer-mode" disabled={disabled} onClick={() => pickMode(m.id)}>
              {m.icon && <Icon name={m.icon} />}{m.label}
            </button>
          ))}
        </div>
      )}
      <div className="composer-card" onMouseDown={e => { if (e.target === e.currentTarget) { e.preventDefault(); area.current?.focus() } }}>
        <textarea ref={area} className="composer-input" rows={minRows} value={text} placeholder={placeholder}
          aria-label={placeholder || 'Message'} disabled={disabled}
          onChange={e => set(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit() } }} />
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
