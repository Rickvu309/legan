import type { HTMLAttributes, MouseEventHandler, ReactNode, Ref } from 'react'
import { useDesignSystem } from '../../../provider/DesignSystemProvider.tsx'
import { Icon } from '../../../icons/Icon.tsx'
import { useCut } from '../../../hooks/useCut.ts'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
import './ResourceLink.css'

export type ResourceLinkTone = 'neutral' | 'accent' | 'review' | 'pending' | 'error'
export type ResourceLinkVariant = 'pill' | 'plain'
export type ResourceLinkElement = HTMLAnchorElement & HTMLButtonElement

export interface ResourceLinkProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title: string
  subtitle?: ReactNode
  icon?: string | ReactNode
  tone?: ResourceLinkTone
  variant?: ResourceLinkVariant
  block?: boolean
  href?: string
  to?: string
  onClick?: MouseEventHandler<HTMLElement>
  onRemove?: MouseEventHandler<HTMLButtonElement>
  className?: string
  ref?: Ref<ResourceLinkElement>
}

const TONE_LABEL: Record<ResourceLinkTone, string> = { neutral: '', accent: 'Open', review: 'In review', pending: 'Pending', error: 'Failed' }

export function ResourceLink({ title, subtitle, icon = 'link', tone = 'neutral', variant = 'pill', block = false, href, to, onClick, onRemove, className = '', ...props }: ResourceLinkProps) {
  const { routeHref } = useDesignSystem()
  const [titleRef, cut] = useCut()
  const body = (
    <>
      <span className="reslink-icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
      <span ref={titleRef} className="reslink-title">{title}</span>
      {subtitle && <>{' '}<span className="reslink-sub">{subtitle}</span></>}
      {tone !== 'neutral' && <span className={`reslink-dot is-${tone}`} role="img" aria-label={TONE_LABEL[tone] || tone} />}
    </>
  )
  return (
    <span className={`reslink${variant === 'plain' ? ' is-plain' : ''}${block ? ' is-block' : ''}${onRemove ? ' has-remove' : ''}${className ? ' ' + className : ''}`}>
      <Tooltip label={cut ? title : ''}>
        {to != null && href == null
          ? <a className="reslink-main" {...props} href={routeHref(to)} onClick={onClick}>{body}</a>
          : href
          ? <a className="reslink-main" {...props} href={href} target="_blank" rel="noreferrer" onClick={onClick}>{body}</a>
          : onClick
            ? <button type="button" className="reslink-main" {...props} onClick={onClick}>{body}</button>
            : <span className="reslink-main" {...props}>{body}</span>}
      </Tooltip>
      {onRemove && (
        <button type="button" className="reslink-remove" onClick={onRemove} aria-label={`Remove ${title}`}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  )
}
