import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '../../components/actions/Button/Button.jsx'
import { useDelayedPending } from '../../hooks/useDelayedPending.js'
import { Dialog } from '../Dialog/Dialog.jsx'
import { openDialog } from '../OverlayHost/OverlayHost.jsx'
import './ConfirmDialog.css'

const FALLBACK_ERROR = 'That did not work. Check your connection, then try again.'
const SELF_ACTIVATING = 'button, a[href], textarea, select, [contenteditable=true]'

export function ConfirmDialog({
  title, body, children, confirm = 'Confirm', cancel = 'Cancel', danger = false, onConfirm, onClose, width = 440, top, className = '',
}) {
  const bodyId = useId()
  const confirmRef = useRef(null)
  const cancelRef = useRef(null)
  const busy = useRef(false)
  const mounted = useRef(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const showPending = useDelayedPending(pending)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    if (error && !pending && !showPending) confirmRef.current?.focus({ preventScroll: true })
  }, [error, pending, showPending])

  const content = body ?? children
  const dismiss = () => { if (!busy.current) onClose?.(false) }
  const fail = reason => {
    busy.current = false
    if (!mounted.current) return
    setPending(false)
    setError(reason instanceof Error && reason.message ? reason.message : FALLBACK_ERROR)
  }

  async function run() {
    if (busy.current) return
    busy.current = true
    setError('')
    let result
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

  function keydown(event) {
    if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return
    const command = event.metaKey || event.ctrlKey
    if (!command && event.target.closest?.(SELF_ACTIVATING)) return
    event.preventDefault()
    run()
  }

  return (
    <Dialog title={title} onClose={dismiss} width={width} top={top} className={('confirm-dialog ' + className).trim()}
      role={danger ? 'alertdialog' : 'dialog'} describedBy={content != null || error ? bodyId : undefined}
      initialFocus={danger ? cancelRef : confirmRef} onKeyDown={keydown}
      footer={<>
        <Button ref={cancelRef} kind="ghost" disabled={pending} onClick={dismiss}>{cancel}</Button>
        <Button ref={confirmRef} kind={danger ? 'danger' : 'primary'} loading={pending && showPending} disabled={pending}
          aria-busy={pending || undefined} onClick={run}>{confirm}</Button>
      </>}>
      {(content != null || error) && (
        <div id={bodyId} className="dialog-body confirm-dialog-body">
          {content}
          {error && <p role="alert" className="confirm-dialog-error">{error}</p>}
        </div>
      )}
    </Dialog>
  )
}

export function confirmDialog({ onClose, ...options }) {
  return new Promise(resolve => {
    openDialog(close => (
      <ConfirmDialog {...options} onClose={confirmed => {
        close()
        onClose?.(confirmed)
        resolve(confirmed)
      }} />
    ))
  })
}
