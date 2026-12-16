import { Badge } from '../../components/data-display/Badge/Badge.jsx'
import { WorkspaceAvatar } from '../../components/data-display/Avatar/Avatar.jsx'
import { Icon } from '../../icons/Icon.jsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.jsx'
import './Rail.css'

// Navigation knows how to present a destination. Its caller owns the route and unread counts.
export function Rail({ label = 'Main', workspace, items, footer = [], current, onNavigate }) {
  function destination(item) {
    const Tag = item.href ? 'a' : 'button'
    return (
      <Tooltip key={item.id} label={item.label} keys={item.keys} side="right">
        <Tag href={item.href} type={item.href ? undefined : 'button'} className="rail-item"
          aria-label={item.label} aria-current={current === item.id ? 'page' : undefined}
          aria-description={item.unread ? 'Unread' : undefined} onClick={e => onNavigate?.(item.id, e)}>
          {item.glyph ?? <Icon name={item.icon} />}
          {item.unread && <Badge dot />}
        </Tag>
      </Tooltip>
    )
  }

  return (
    <nav className="rail" aria-label={label}>
      {workspace && (
        <Tooltip label={workspace.name} side="right">
          <button type="button" className="rail-ws" ref={workspace.ref}
            aria-haspopup="menu" aria-expanded={workspace.expanded} onClick={workspace.onClick}>
            <WorkspaceAvatar label={workspace.initials} />
            <Icon name="chevronDown" size={10} />
            <span className="sr-only"> Workspace menu{workspace.name && ' for ' + workspace.name}</span>
          </button>
        </Tooltip>
      )}
      {items.map(destination)}
      {footer.length > 0 && <div className="rail-bottom">{footer.map(destination)}</div>}
    </nav>
  )
}
