import { useRef } from 'react'
import type { CSSProperties, ElementType, HTMLAttributes, ReactNode, Ref } from 'react'
import { useDesignSystem } from '../../provider/DesignSystemProvider.tsx'
import { SidebarToggle } from '../Sidebar/Sidebar.tsx'
import { isCut } from '../../hooks/useCut.ts'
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

function CrumbLabel({ item: { label, to, tooltip }, current }: { item: Crumb; current: boolean }) {
  const { routeHref } = useDesignSystem()
  const ref = useRef<HTMLElement>(null)
  const tip = () => tooltip || (typeof label === 'string' && ref.current && isCut(ref.current) ? label : '')
  return (
    <Tooltip label={tip}>
      {to ? <a ref={ref as Ref<HTMLAnchorElement>} className="crumb-label" href={routeHref(to)}>{label}</a>
        : <span ref={ref} className="crumb-label" aria-current={current ? 'page' : undefined}>{label}</span>}
    </Tooltip>
  )
}

export function Crumbs({ items, after }: CrumbsProps) {
  return (
    <div className="crumb">
      {items.map((it, i) => (
        <span key={i} className={'crumb-item' + (i < items.length - 1 ? ' crumb-parent' : '')}>
          {i > 0 && <span className="sep" aria-hidden="true">›</span>}
          <CrumbLabel item={it} current={i === items.length - 1} />
        </span>
      ))}
      {after}
    </div>
  )
}
