import type { ReactElement, ReactNode } from 'react'
import { Icon } from '../../icons/Icon.tsx'
import { Avatar, usePerson } from '../../components/data-display/Avatar/Avatar.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import { useCut } from '../../hooks/useCut.ts'
import './ActivityTimeline.css'

export interface ActivityTimelineProps {
  title?: string
  actions?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  className?: string
}

export interface ActivityItemProps {
  label?: string
  actor?: string
  actorName?: string
  icon?: string | ReactElement
  action?: ReactNode
  time?: ReactNode
  children?: ReactNode
  reactions?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  className?: string
}

export function ActivityTimeline({ title = 'Activity', actions, children, footer, className = '' }: ActivityTimelineProps) {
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

export function ActivityItem({ label, actor, actorName, icon, action, time, children, reactions, actions, footer, className = '' }: ActivityItemProps) {
  const person = usePerson(actor)
  const name = actorName ?? person?.name
  const [nameRef, nameCut] = useCut<HTMLSpanElement>()
  const lead = icon
    ? <span className="actfeed-glyph">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
    : actor && <span className="actfeed-glyph" aria-hidden={name ? true : undefined}><Avatar id={actor} size={children ? 18 : 14} /></span>
  if (children == null) {
    return (
      <Text as="li" variant="caption" tone="muted" className={'actfeed-event ' + className}>
        {lead}
        <span className="actfeed-text">
          {name && <span className="actfeed-actor">{name}</span>}{action && <> {action}</>}
          {time && <><span className="actfeed-gap"> </span><time className="actfeed-time">{time}</time></>}
        </span>
      </Text>
    )
  }
  return (
    <li className={'actfeed-comment ' + className}>
      <article className="actfeed-card" aria-label={label ?? (name ? 'Comment by ' + name : 'Comment')}>
        <header className="actfeed-card-head">
          {lead}
          {(name || action || time) && <span className="actfeed-card-main">
            {name && <Tooltip label={nameCut ? name : ''}><span ref={nameRef} className="actfeed-actor">{name}</span></Tooltip>}
            {(action || time) && <span className="actfeed-card-meta">{action && <span className="actfeed-action">{action}</span>}{time && <time className="actfeed-time">{time}</time>}</span>}
          </span>}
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
