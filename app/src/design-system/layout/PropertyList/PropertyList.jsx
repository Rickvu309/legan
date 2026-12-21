import { Icon } from '../../icons/Icon.jsx'
import { useCut } from '../../hooks/useCut.js'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.jsx'
import './PropertyList.css'

export function PropertyList({ children, className = '', style }) {
  return <div className={'proplist ' + className} style={style}>{children}</div>
}

export function PropertySection({ title, action, children, className = '' }) {
  return (
    <section className={'proplist-section ' + className} aria-label={title}>
      {(title || action) && (
        <header className="proplist-head">
          <span className="proplist-title">{title}</span>
          {action}
        </header>
      )}
      <div className="proplist-rows">{children}</div>
    </section>
  )
}

const textOf = node => typeof node === 'string' || typeof node === 'number' ? String(node)
  : Array.isArray(node) && node.length && node.every(part => typeof part === 'string' || typeof part === 'number') ? node.join('') : ''

export function PropertyRow({ icon, label, children, placeholder, tip, trailing, chevron = false, href, onClick, disabled, className = '', ...rest }) {
  const empty = children == null || children === false || children === ''
  const lead = typeof icon === 'string' ? <Icon name={icon} /> : icon
  const [value, cut] = useCut()
  const text = empty ? '' : tip || textOf(children)
  const body = (
    <>
      {lead && <span className="proplist-icon">{lead}</span>}
      {label && <span className="proplist-sr">{label}: </span>}
      <span ref={value} className={'proplist-value' + (empty ? ' placeholder' : '')}>{empty ? placeholder : children}</span>
      {trailing && <span className="proplist-trailing">{trailing}</span>}
      {chevron && <Icon name="caretDown" className="proplist-chevron" />}
    </>
  )
  const cls = 'proplist-row ' + className
  const row = href ? <a href={href} className={cls + ' interactive'} onClick={onClick} {...rest}>{body}</a>
    : onClick ? <button type="button" className={cls + ' interactive'} onClick={onClick} disabled={disabled} {...rest}>{body}</button>
    : <div className={cls} {...rest}>{body}</div>
  return <Tooltip label={cut ? text : ''}>{row}</Tooltip>
}
