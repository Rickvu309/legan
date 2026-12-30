import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '../../components/actions/Button/Button.tsx'
import { composing } from '../../hooks/composing.ts'
import { useDelayedPending } from '../../hooks/useDelayedPending.ts'
import { Dialog } from '../Dialog/Dialog.tsx'
import { openDialog } from '../OverlayHost/OverlayHost.tsx'
import { answered } from './confirm/answered.ts'
import './ConfirmDialog.css'

const FALLBACK_ERROR = 'That did not work. Check your connection, then try again.'
const SELF_ACTIVATING = 'button, a[href], textarea, select, [contenteditable=true]'

export interface ConfirmDialogProps {
  title?: ReactNode
  body?: ReactNode
  children?: ReactNode
  confirm?: ReactNode
  confirmDisabled?: boolean
  cancel?: ReactNode
  tone?: 'neutral' | 'danger'
  afterFailure?: { retry: ReactNode; anyway: ReactNode }
  onConfirm?: () => void | PromiseLike<unknown>
  onClose?: (confirmed: boolean) => void
  width?: number | string
  top?: number | string
  className?: string
}

export function ConfirmDialog({
  title, body, children, confirm = 'Confirm', confirmDisabled = false, cancel = 'Cancel', tone = 'neutral', afterFailure, onConfirm, onClose, width = 440, top, className = '',
}: ConfirmDialogProps) {
  const danger = tone === 'danger'
  const bodyId = useId()
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const busy = useRef(false)
  const mounted = useRef(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [failed, setFailed] = useState(false)
  const showPending = useDelayedPending(pending)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    if (error && !pending && !showPending && !confirmDisabled) confirmRef.current?.focus({ preventScroll: true })
  }, [error, pending, showPending, confirmDisabled])

  const content = body ?? children
  const dismiss = () => { if (!busy.current) onClose?.(false) }
  const fail = (reason: unknown) => {
    busy.current = false
    if (!mounted.current) return
    setPending(false)
    setFailed(true)
    setError(reason instanceof Error && reason.message ? reason.message : FALLBACK_ERROR)
  }

  async function run() {
    if (busy.current || confirmDisabled) return
    busy.current = true
    setError('')
    let result: void | PromiseLike<unknown> | undefined
    try {
      result = onConfirm?.()
    } catch (reason) {
      fail(reason)
      return
    }
    if (result && typeof result.then === 'function') {
      setPending(true)
      try {
        await result
      } catch (reason) {
        fail(reason)
        return
      }
    }
    busy.current = false
    if (mounted.current) onClose?.(true)
  }

  function keydown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Enter' || composing(event) || event.defaultPrevented) return
    if (event.repeat) return event.preventDefault()
    const command = event.metaKey || event.ctrlKey
    if (!command && (event.target as Element).closest?.(SELF_ACTIVATING)) return
    event.preventDefault()
    run()
  }

  return (
    <Dialog title={title} onClose={dismiss} width={width} top={top} className={('confirm-dialog ' + className).trim()}
      role={danger ? 'alertdialog' : 'dialog'} describedBy={content != null || error ? bodyId : undefined}
      initialFocus={danger ? cancelRef : confirmRef} onKeyDown={keydown}
      footer={<>
        <Button ref={cancelRef} kind="ghost" disabled={pending} onClick={dismiss}>{cancel}</Button>
        {failed && afterFailure && <Button disabled={pending} onClick={() => onClose?.(true)}>{afterFailure.anyway}</Button>}
        <Button ref={confirmRef} kind={danger ? 'danger' : 'primary'} loading={pending && showPending} disabled={pending || confirmDisabled}
          aria-busy={pending || undefined} onClick={run}>{failed && afterFailure ? afterFailure.retry : confirm}</Button>
      </>}>
      {(content != null || (error && !confirmDisabled)) && (
        <div id={bodyId} className="dialog-body confirm-dialog-body">
          {content}
          {error && !confirmDisabled && <p role="alert" className="confirm-dialog-error">{error}</p>}
        </div>
      )}
    </Dialog>
  )
}

export function confirmDialog({ onClose, ...options }: ConfirmDialogProps): Promise<boolean> {
  return answered(openDialog, answer => (
    <ConfirmDialog {...options} onClose={(confirmed: boolean) => {
      answer(confirmed)
      onClose?.(confirmed)
    }} />
  ))
}
