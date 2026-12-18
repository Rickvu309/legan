import { Dialog, IconButton } from '../../../design-system'

export function WsDialog({ title, onClose, width = 540, top, children, label }) {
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
