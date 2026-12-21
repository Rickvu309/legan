import type { CSSProperties, MouseEvent, ReactNode, Ref } from 'react'
import { Badge } from '../../components/data-display/Badge/Badge.tsx'
import { WorkspaceAvatar } from '../../components/data-display/Avatar/Avatar.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import './Rail.css'

export interface RailItem {
  id: string
  label: string
  icon?: string
  glyph?: ReactNode
  href?: string
  tooltip?: ReactNode
  keys?: string | string[]
  unread?: boolean
  expanded?: boolean
  ref?: Ref<HTMLElement>
  onClick?: (event: MouseEvent<HTMLElement>) => void
}

export interface RailWorkspace {
  name?: string
  initials?: string
  color?: string
  expanded?: boolean
  ref?: Ref<HTMLButtonElement>
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
}

export interface RailProps {
  label?: string
  workspace?: RailWorkspace | null
  items: RailItem[]
  footer?: RailItem[]
  current?: string
  onNavigate?: (id: string, event: MouseEvent<HTMLElement>) => void
}

type WorkspaceStyle = CSSProperties & { '--ws-color': string }

export function Rail({ label = 'Main', workspace, items, footer = [], current, onNavigate }: RailProps) {
  function destination(item: RailItem) {
    const Tag = item.href ? 'a' : 'button'
    const menu = item.expanded !== undefined
    return (
      <Tooltip key={item.id} label={item.tooltip ?? item.label} keys={item.keys} side="right">
        <Tag ref={item.ref as Ref<HTMLAnchorElement & HTMLButtonElement> | undefined} href={item.href} type={item.href ? undefined : 'button'} className="rail-item"
          aria-label={item.label} aria-current={current === item.id ? 'page' : undefined}
          aria-haspopup={menu ? 'menu' : undefined} aria-expanded={menu ? !!item.expanded : undefined}
          aria-description={item.unread ? 'Unread' : undefined} onClick={(e: MouseEvent<HTMLElement>) => { item.onClick?.(e); onNavigate?.(item.id, e) }}>
          {item.glyph ?? <Icon name={item.icon!} />}
          {item.unread && <Badge dot />}
        </Tag>
      </Tooltip>
    )
  }

  const workspaceStyle: WorkspaceStyle | undefined = workspace?.color ? { '--ws-color': workspace.color } : undefined
  return (
    <nav className="rail" aria-label={label}>
      {workspace && (
        <Tooltip label={workspace.name} side="right">
          <button type="button" className="rail-ws" ref={workspace.ref} style={workspaceStyle}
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
