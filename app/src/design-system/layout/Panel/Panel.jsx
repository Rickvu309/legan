import { SidebarToggle } from '../Sidebar/Sidebar.jsx'
import './Panel.css'

// Main content card. `title` may be text or nodes (breadcrumbs); `actions` sit on the right of the header.
export function Panel({ title, actions: right, toolbar, children, className = '', bodyClassName = '', style }) {
  return (
    <main className={'panel ' + className} style={style}>
      {title !== undefined && (
        <header className="panel-head">
          <SidebarToggle />
          <div className="panel-title">{title}</div>
          <div className="spacer" />
          {right}
        </header>
      )}
      {title === undefined && <div className="panel-float"><SidebarToggle /></div>}
      {toolbar && <div className="panel-tools">{toolbar}</div>}
      <div className={'panel-body ' + bodyClassName}>{children}</div>
    </main>
  )
}

// Breadcrumb: <Crumbs items={[{ label: 'Marketing', to: '/team/mkt' }, { label: 'Issues' }]} />
export function Crumbs({ items, after }) {
  return (
    <div className="crumb">
      {items.map((it, i) => (
        <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {i > 0 && <span className="sep">›</span>}
          {it.to ? <a href={'#' + it.to}>{it.label}</a> : <span>{it.label}</span>}
        </span>
      ))}
      {after}
    </div>
  )
}
