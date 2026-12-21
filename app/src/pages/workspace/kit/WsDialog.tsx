import type { ComponentProps, ReactNode } from 'react'
import { Dialog, IconButton } from '../../../design-system/index.ts'

type DialogProps = ComponentProps<typeof Dialog>

type WsDialogProps = {
  title: string
  onClose: () => void
  width?: DialogProps['width']
  top?: DialogProps['top']
  children?: ReactNode
  label?: string
}

export function WsDialog({ title, onClose, width = 540, top, children, label }: WsDialogProps) {
  return (
    <Dialog onClose={onClose} width={width} top={top} label={label || title} className="ws-dlg">
      <div className="ws-dhead">
        <div className="ws-dlg-title">{title}</div>
        <IconButton icon="close" size="sm" label="Close" onClick={onClose} />
      </div>
      {children}
    </Dialog>
  )
}
