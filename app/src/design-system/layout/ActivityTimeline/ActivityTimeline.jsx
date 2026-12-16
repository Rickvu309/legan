import { Icon } from '../../icons/Icon.jsx'
import { Avatar, usePerson } from '../../components/data-display/Avatar/Avatar.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import './ActivityTimeline.css'

// An issue's Activity: a heading with optional actions on the right (Unsubscribe, subscribers), then timeline items.
// `footer` sits under the list, for a comment box.
export function ActivityTimeline({ title = 'Activity', actions, children, footer, className = '' }) {
  return (
    <section className={'actfeed ' + className} aria-label={title}>
      <header className="actfeed-head">
        <Text as="h2" variant="section" tone="heading" className="actfeed-title">{title}</Text>
        <span className="spacer" />
        {actions && <div className="actfeed-actions">{actions}</div>}
      </header>
      <ol className="actfeed-list">{children}</ol>
      {footer && <div className="actfeed-foot">{footer}</div>}
    </section>
  )
}

// One timeline entry. Without children it is a compact event ("Lan Nguyen changed status, 2h ago");
// with children it is a comment card: header, body (paragraphs, lists, code, quotes) and optional reactions.
// actor: a person id or 'legan'; actorName overrides the shown name; icon replaces the avatar for system events.
// footer: the card's last row, edge to edge under a hairline, for Linear's "Leave a reply…" box.
export function ActivityItem({ actor, actorName, icon, action, time, children, reactions, actions, footer, className = '' }) {
  const person = usePerson(actor)
  const name = actorName ?? person?.name
  const lead = icon
    ? <span className="actfeed-glyph">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
    : actor && <span className="actfeed-glyph"><Avatar id={actor} size={children ? 18 : 14} /></span>
  if (children == null) {
    return (
      <Text as="li" variant="caption" tone="muted" className={'actfeed-event ' + className}>
        {lead}
        <span className="actfeed-text">
          {name && <span className="actfeed-actor">{name}</span>}{action && <> {action}</>}
          {time && <time className="actfeed-time">{time}</time>}
        </span>
      </Text>
    )
  }
  return (
    <li className={'actfeed-comment ' + className}>
      <article className="actfeed-card" aria-label={name ? 'Comment by ' + name : 'Comment'}>
        <header className="actfeed-card-head">
          {lead}
          {name && <span className="actfeed-actor">{name}</span>}
          {action && <span className="actfeed-action">{action}</span>}
          {time && <time className="actfeed-time">{time}</time>}
          <span className="spacer" />
          {actions && <div className="actfeed-card-actions">{actions}</div>}
        </header>
        <div className="actfeed-body">{children}</div>
        {reactions && <div className="actfeed-reactions">{reactions}</div>}
        {footer && <div className="actfeed-card-foot">{footer}</div>}
      </article>
    </li>
  )
}
