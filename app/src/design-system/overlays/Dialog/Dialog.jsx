import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { useInstant } from '../modality.js'
import { exitGhost } from '../exit.js'
import { getLastAnchor } from '../Popover/Popover.jsx'
import './Dialog.css'

/* ---------- Dialog ---------- */

export function Dialog({ onClose, width = 540, title, children, footer, className = '', top, label }) {
  const ref = useRef(null)
  const instant = useInstant()
  const close = useRef(onClose)
  close.current = onClose
  const scrim = useRef(null)
  useLayoutEffect(() => () => exitGhost(scrim.current, [[null, [{ opacity: 1 }, { opacity: 0 }]], ['.dialog', [{ transform: 'scale(1)' }, { transform: 'scale(.97)' }]]], 150), [])
  // read during render, before an autoFocus child takes focus
  const [opener] = useState(() => document.activeElement)
  useEffect(() => {
    // a dialog opened from a menu item: the menu is gone, so return focus to the menu's trigger
    const prev = opener?.isConnected && opener !== document.body ? opener : getLastAnchor()
    if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector('input,textarea,button:not([aria-label=Close])')?.focus()
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current?.() } }
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('keydown', key, true); if (prev?.isConnected) prev.focus?.() }
  }, [])
  return createPortal(
    <div ref={scrim} className="scrim" data-instant={instant || undefined} onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      <div ref={ref} className={'dialog ' + className} style={{ width, marginTop: top }} role="dialog" aria-modal="true" aria-label={label || (typeof title === 'string' ? title : undefined)}>
        {title !== undefined && (
          <div className="dialog-head">
            <div className="dialog-title">{title}</div>
            <IconButton icon="close" size="sm" label="Close" onClick={onClose} />
          </div>
        )}
        {children}
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>, document.body)
}
