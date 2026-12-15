import { useId } from 'react'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Stack } from '../../components/primitives/Stack/Stack.jsx'
import { Dialog } from '../../overlays/Dialog/Dialog.jsx'
import './FormDialog.css'

// The submit button targets the form by id so Enter and a click follow the same path.
export function FormDialog({ title, onClose, onSubmit, submitLabel, disabled, loading, children, width, top, ...props }) {
  const id = useId()
  return (
    <Dialog title={title} onClose={onClose} width={width} top={top} {...props}
      footer={<>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button form={id} type="submit" kind="primary" disabled={disabled} loading={loading}>{submitLabel}</Button>
      </>}>
      <Stack as="form" id={id} className="dialog-body form-dialog" gap={4} noValidate
        onSubmit={event => {
          event.preventDefault()
          if (!disabled && !loading) onSubmit(event)
        }}>
        {children}
      </Stack>
    </Dialog>
  )
}
