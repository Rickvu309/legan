import { useId, type ReactNode, type SubmitEvent } from 'react'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { Dialog, type DialogProps } from '../../overlays/Dialog/Dialog.tsx'
import './FormDialog.css'

export interface FormDialogProps extends Omit<DialogProps, 'title' | 'onClose' | 'width' | 'top' | 'footer' | 'children'> {
  title?: ReactNode
  onClose?: () => void
  onSubmit: (event: SubmitEvent<HTMLElement>) => void
  submitLabel: ReactNode
  disabled?: boolean
  loading?: boolean
  children?: ReactNode
  width?: number | string
  top?: number | string
}

export function FormDialog({ title, onClose, onSubmit, submitLabel, disabled, loading, children, width, top, ...props }: FormDialogProps) {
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
