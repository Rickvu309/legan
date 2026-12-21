import { useDesignSystem } from '../../../provider/DesignSystemProvider.jsx'
import { Icon } from '../../../icons/Icon.jsx'
import { useCut } from '../../../hooks/useCut.js'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.jsx'
import { breakable } from '../../primitives/Text/breakable.jsx'
import './ResourceLink.css'

const TONE_LABEL = { neutral: '', accent: 'Open', review: 'In review', pending: 'Pending', error: 'Failed' }

export function ResourceLink({ title, subtitle, icon = 'link', tone = 'neutral', variant = 'pill', block = false, href, to, onClick, onRemove, className = '', ...props }) {
  const { routeHref } = useDesignSystem()
  const [titleRef, cut] = useCut()
  const body = (
    <>
      <span className="reslink-icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
      <span ref={titleRef} className="reslink-title">{breakable(title)}</span>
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
