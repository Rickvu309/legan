import type { CSSProperties, HTMLAttributes, MouseEvent, ReactElement, ReactNode, Ref } from 'react'
import { Icon } from '../../icons/Icon.tsx'
import { useCut } from '../../hooks/useCut.ts'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import './PropertyList.css'

export interface PropertyListProps {
  children?: ReactNode
  className?: string
  style?: CSSProperties
}

export interface PropertySectionProps {
  title?: string
  action?: ReactNode
  children?: ReactNode
  className?: string
}

export interface PropertyRowProps extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'onClick'> {
  ref?: Ref<HTMLElement>
  icon?: string | ReactElement
  label?: string
  children?: ReactNode
  placeholder?: ReactNode
  tip?: string
  trailing?: ReactNode
  chevron?: boolean
  href?: string
  onClick?: (event: MouseEvent<HTMLElement>) => void
  disabled?: boolean
  className?: string
}

export function PropertyList({ children, className = '', style }: PropertyListProps) {
  return <div className={'proplist ' + className} style={style}>{children}</div>
}

export function PropertySection({ title, action, children, className = '' }: PropertySectionProps) {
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

const textOf = (node: ReactNode): string => typeof node === 'string' || typeof node === 'number' ? String(node)
  : Array.isArray(node) && node.length && node.every(part => typeof part === 'string' || typeof part === 'number') ? node.join('') : ''

export function PropertyRow({ icon, label, children, placeholder, tip, trailing, chevron = false, href, onClick, disabled, className = '', ref, ...rest }: PropertyRowProps) {
  const rowRef = ref as Ref<HTMLAnchorElement & HTMLButtonElement & HTMLDivElement> | undefined
  const empty = children == null || children === false || children === ''
  const lead = typeof icon === 'string' ? <Icon name={icon} /> : icon
  const [value, cut] = useCut<HTMLSpanElement>()
  const text = empty ? '' : tip || textOf(children)
  const body = (
    <>
      {lead && <span className="proplist-icon" aria-hidden={label ? true : undefined}>{lead}</span>}
      {label && <span className="proplist-sr">{label}: </span>}
      <span ref={value} className={'proplist-value' + (empty ? ' placeholder' : '')}>{empty ? placeholder : children}</span>
      {trailing && <span className="proplist-trailing">{trailing}</span>}
      {chevron && <Icon name="caretDown" className="proplist-chevron" />}
    </>
  )
  const cls = 'proplist-row ' + className
  const row = href ? <a href={href} className={cls + ' interactive'} onClick={onClick} ref={rowRef} {...rest}>{body}</a>
    : onClick ? <button type="button" className={cls + ' interactive'} onClick={onClick} disabled={disabled} ref={rowRef} {...rest}>{body}</button>
    : <div className={cls} ref={rowRef} {...rest}>{body}</div>
  return <Tooltip label={cut ? text : ''}>{row}</Tooltip>
}
