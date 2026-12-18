import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { useInstant } from '../modality.js'
import { DURATION } from '../../foundations/motion.js'
import { useExit } from '../exit.js'
import { returnTarget, useLayer } from '../layers.js'
import './Dialog.css'

export function Dialog({ onClose, width = 540, title, children, footer, className = '', top, label, initialFocus, role = 'dialog', describedBy, onKeyDown }) {
  const ref = useRef(null)
  const id = useId()
  const instant = useInstant()
  const scrim = useExit([[null, [{ opacity: 1 }, { opacity: 0 }]], ['.dialog', [{ transform: 'scale(1)' }, { transform: 'scale(.97)' }]]], DURATION.base)
  const [trigger] = useState(returnTarget)
  useLayer(ref, { modal: true, onDismiss: onClose, trigger, initialFocus })

  return createPortal(
    <div ref={scrim} className="scrim" data-instant={instant || undefined} onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      <div ref={ref} className={'dialog ' + className} tabIndex={-1} role={role} aria-modal="true"
        aria-label={label} aria-describedby={describedBy} onKeyDown={onKeyDown} aria-labelledby={!label && title != null ? id : undefined}
        style={{ width, '--dialog-offset': typeof top === 'number' ? top + 'px' : top }}>
        {title != null && (
          <div className="dialog-head">
            <div id={id} className="dialog-title">{title}</div>
            <IconButton icon="close" size="sm" label="Close" onClick={onClose} />
          </div>
        )}
        {children}
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>, document.body)
}
