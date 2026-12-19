import { useDesignSystem } from '../../provider/DesignSystemProvider.jsx'
import { SidebarToggle } from '../Sidebar/Sidebar.jsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.jsx'
import './Panel.css'

export function Panel({ as: Tag = 'main', title, actions: right, toolbar, children, className = '', bodyClassName = '', bodyRef, style, ...props }) {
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

export function Crumbs({ items, after }) {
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
