import type { CSSProperties, ElementType, HTMLAttributes, ReactNode, Ref } from 'react'
import { useDesignSystem } from '../../provider/DesignSystemProvider.tsx'
import { SidebarToggle } from '../Sidebar/Sidebar.tsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import './Panel.css'

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  as?: ElementType
  title?: ReactNode
  actions?: ReactNode
  toolbar?: ReactNode
  children?: ReactNode
  className?: string
  bodyClassName?: string
  bodyRef?: Ref<HTMLDivElement>
  style?: CSSProperties
}

export interface Crumb {
  label: ReactNode
  to?: string
  tooltip?: ReactNode
}

export interface CrumbsProps {
  items: Crumb[]
  after?: ReactNode
}

export function Panel({ as: Tag = 'main', title, actions: right, toolbar, children, className = '', bodyClassName = '', bodyRef, style, ...props }: PanelProps) {
  return (
    <Tag {...props} className={'panel ' + className} style={style}>
      {title !== undefined && (
        <header className="panel-head">
          {Tag === 'main' && <SidebarToggle />}
          <div className="panel-title">{title}</div>
          <div className="spacer" />
          {right}
        </header>
      )}
      {Tag === 'main' && title === undefined && <div className="panel-float"><SidebarToggle /></div>}
      {toolbar && <div className="panel-tools">{toolbar}</div>}
      <div ref={bodyRef} className={'panel-body ' + bodyClassName}>{children}</div>
    </Tag>
  )
}

export function Crumbs({ items, after }: CrumbsProps) {
  const { routeHref } = useDesignSystem()
  return (
    <div className="crumb">
      {items.map((it, i) => (
        <span key={i} className={'crumb-item' + (i < items.length - 1 ? ' crumb-parent' : '')}>
          {i > 0 && <span className="sep" aria-hidden="true">›</span>}
          <Tooltip label={it.tooltip || ''}>
            {it.to ? <a className="crumb-label" href={routeHref(it.to)}>{it.label}</a>
              : <span className="crumb-label" aria-current={i === items.length - 1 ? 'page' : undefined}>{it.label}</span>}
          </Tooltip>
        </span>
      ))}
      {after}
    </div>
  )
}
