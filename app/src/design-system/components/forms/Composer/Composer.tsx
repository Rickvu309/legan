import { useId, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { SegmentedControl } from '../../navigation/SegmentedControl/SegmentedControl.tsx'
import { IconButton } from '../../actions/IconButton/IconButton.tsx'
import { Textarea } from '../Input/Input.tsx'
import { Keys } from '../../data-display/Kbd/Kbd.tsx'
import { composing } from '../../../hooks/composing.ts'
import { sendsMessage, typesByTouch } from '../../../hooks/sendKey.ts'
import './Composer.css'

export interface ComposerMode {
  id: string
  label?: string
  icon?: string
  tip?: string
  disabled?: boolean
}

export interface ComposerSubmitOptions {
  mode: string | undefined
  background?: boolean
}

export interface ComposerAssist {
  list: ReactNode
  field: HTMLAttributes<HTMLTextAreaElement>
  look: () => void
  key: (event: KeyboardEvent) => boolean
  close: () => void
}

export interface ComposerProps {
  variant?: 'prompt' | 'comment' | 'reply'
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  onSubmit?: (text: string, options: ComposerSubmitOptions) => void
  placeholder?: string
  label?: string
  'aria-describedby'?: string
  modes?: ComposerMode[]
  mode?: string
  onModeChange?: (id: string) => void
  modesIconOnly?: boolean
  modeTools?: ReactNode
  leading?: ReactNode
  card?: ReactNode
  attachments?: ReactNode
  submitReason?: string
  footerLeft?: ReactNode
  footerRight?: ReactNode
  submitLabel?: string
  enterSends?: boolean
  backgroundLabel?: ReactNode
  disabled?: boolean
  submitting?: boolean
  allowEmpty?: boolean
  rows?: number
  inputRef?: RefObject<HTMLTextAreaElement | null>
  assist?: ComposerAssist
  className?: string
}

export function Composer({
  variant = 'prompt', value, defaultValue = '', onChange, onSubmit, placeholder,
  label, 'aria-describedby': describedBy,
  modes, mode, onModeChange, modesIconOnly = false, modeTools, leading, card, attachments, submitReason, footerLeft, footerRight, submitLabel = 'Send', enterSends = false, backgroundLabel,
  disabled = false, submitting = false, allowEmpty = false, rows, inputRef, assist, className = '',
}: ComposerProps) {
  const controlled = value !== undefined
  const [own, setOwn] = useState(defaultValue)
  const text = controlled ? value : own
  const [ownMode, setOwnMode] = useState(mode ?? modes?.[0]?.id)
  const currentMode = mode ?? ownMode
  const ownArea = useRef<HTMLTextAreaElement>(null)
  const area = inputRef ?? ownArea
  const reasonId = useId()
  const described = [describedBy, submitReason && reasonId].filter(Boolean).join(' ') || undefined
  const inline = variant === 'comment' || variant === 'reply'
  const minRows = rows ?? (inline ? 1 : 2)

  const set = (v: string) => { if (!controlled) setOwn(v); onChange?.(v) }
  const canSend = !disabled && !submitting && (allowEmpty || text.trim().length > 0)
  const submit = (background = false) => {
    if (!canSend) return
    onSubmit?.(text, background ? { mode: currentMode, background } : { mode: currentMode })
    if (!controlled) setOwn('')
  }
  const sendKeys = !enterSends ? 'Mod ↵' : typesByTouch() ? undefined : '↵'
  const sendTip = backgroundLabel && (
    <span className="composer-send-tip">
      <span>{submitLabel}</span>{sendKeys && <Keys keys={sendKeys} />}
      <span>{backgroundLabel}</span><Keys keys="Mod ⇧ ↵" />
    </span>
  )
  const pickMode = (id: string) => { if (mode === undefined) setOwnMode(id); onModeChange?.(id) }
  const left = footerLeft && <div className="composer-left">{footerLeft}</div>

  return (
    <div className={`composer ${variant} ${className}`} data-disabled={disabled || undefined}>
      {!!modes?.length && (
        <div className="composer-modes-row">
          <SegmentedControl options={modes} value={currentMode} onChange={pickMode} label="Mode"
            variant="pills" className="composer-modes" iconOnly={modesIconOnly} disabled={disabled} />
          {modeTools && <><span className="composer-modes-divider" aria-hidden="true" />{modeTools}</>}
        </div>
      )}
      {card ?? <div className="composer-card" onMouseDown={e => { if (e.target === e.currentTarget) { e.preventDefault(); area.current?.focus() } }}>
        {assist?.list}
        {leading && inline && <span className="composer-lead">{leading}</span>}
        <Textarea bare autoSize ref={area} className="composer-input" rows={minRows} value={text} placeholder={placeholder}
          aria-label={label || placeholder || 'Message'} aria-describedby={described} disabled={disabled}
          {...assist?.field} onSelect={assist?.look} onBlur={assist?.close}
          onChange={e => { set(e.target.value); assist?.look() }}
          onKeyDown={e => {
            if (composing(e) || assist?.key(e)) return
            if (sendsMessage(e, enterSends)) { e.preventDefault(); submit(!!backgroundLabel && e.shiftKey) }
            else if (e.key === 'Escape' && inline) e.currentTarget.blur()
          }} />
        {attachments}
        {inline && left}
        <div className="composer-foot">
          {!inline && left}
          <div className="composer-right">
            {footerRight}
            <IconButton icon="send" label={submitLabel} tooltip={submitReason || sendTip || undefined} keys={submitReason || sendTip ? undefined : sendKeys} kind="secondary" size={inline ? 'sm' : 'md'}
              className="composer-send" disabled={!canSend && !submitReason} aria-disabled={!canSend && submitReason ? true : undefined}
              aria-describedby={submitReason ? reasonId : undefined} aria-busy={submitting || undefined} onClick={() => submit()} />
          </div>
        </div>
        {submitReason && <span id={reasonId} className="sr-only">{submitReason}</span>}
      </div>}
    </div>
  )
}
