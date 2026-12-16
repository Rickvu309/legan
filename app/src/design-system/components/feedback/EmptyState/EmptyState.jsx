import { Icon } from '../../../icons/Icon.jsx'
import { Kbd } from '../../data-display/Kbd/Kbd.jsx'
import { EmptyIllustration, EMPTY_ILLUSTRATIONS } from './EmptyIllustrations.jsx'
import './EmptyState.css'

// One empty state for the whole app, Linear style.
// Without `illustration` or `variant` it is the original block: icon tile, title, one line, actions.
// variant 'feature' (the default once an illustration is set): drawing, 15px title, 13px muted body up to 340px wide,
//   an optional second paragraph, then a primary action and at most one secondary. Linear's Active issues, Initiatives, Views.
// variant 'compact': drawing and one muted 13px caption, centered. Linear's "Nothing to review" and "No notification selected".
// The block is as wide as its content and sits in the middle; `after` holds extra content below the actions (like recent searches).
export function EmptyState({ icon, illustration, variant, title, text, secondaryText, children, after }) {
  const kind = variant ?? (illustration ? 'feature' : null)
  const art = typeof illustration === 'string'
    ? (EMPTY_ILLUSTRATIONS[illustration] && <EmptyIllustration name={illustration} />)
    : illustration

  if (kind === 'compact') {
    return (
      <div className="empty empty-compact">
        <div className="empty-compact-col">
          {art && <div className="empty-art">{art}</div>}
          {title && <p className="empty-caption">{title}</p>}
          {text && <p className="empty-caption">{text}</p>}
          {children && <div className="empty-acts">{children}</div>}
          {after && <div className="empty-after">{after}</div>}
        </div>
      </div>
    )
  }

  return (
    <div className={'empty' + (kind ? ' empty-' + kind : '')}>
      <div className="empty-col">
        {art ? <div className="empty-art">{art}</div> : icon && <span className="empty-tile"><Icon name={icon} size={26} /></span>}
        {title && <h2 className="empty-title">{title}</h2>}
        {text && <p className="empty-text">{text}</p>}
        {secondaryText && <p className="empty-text empty-second">{secondaryText}</p>}
        {children && <div className="empty-acts">{children}</div>}
        {after && <div className="empty-after">{after}</div>}
      </div>
    </div>
  )
}

// A key sequence on a primary button, Linear's "N then I": keys={['N', 'I']}.
export function EmptyChord({ keys, kind = 'on-accent' }) {
  return (
    <span className="empty-chord">
      {keys.map((key, i) => <span key={i} className="empty-chord-step">{i > 0 && <span className="empty-chord-then">then</span>}<Kbd kind={kind}>{key}</Kbd></span>)}
    </span>
  )
}
