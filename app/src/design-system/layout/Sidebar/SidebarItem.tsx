import type { AriaAttributes, MouseEventHandler, ReactElement, ReactNode, Ref } from 'react'
import { Keys } from '../../components/data-display/Kbd/Kbd.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { useDesignSystem } from '../../provider/DesignSystemProvider.tsx'
import './Sidebar.css'

export interface SidebarItemProps extends Pick<AriaAttributes, 'aria-haspopup' | 'aria-expanded' | 'aria-label'> {
  icon?: string | ReactElement
  children: string
  detail?: string
  to?: string
  onClick?: MouseEventHandler<HTMLElement>
  current?: boolean
  count?: number
  countLabel?: string
  keys?: string
  end?: ReactNode
  className?: string
  ref?: Ref<HTMLElement>
}

export function SidebarItem({ icon, children, detail, to, onClick, current, count, countLabel, keys, end, className = '', ref, ...aria }: SidebarItemProps) {
  const { routeHref } = useDesignSystem()
  const after = (
    <>
      {!!count && <>{' '}<span className="count">{count}{countLabel && <span className="sr-only"> {countLabel}</span>}</span></>}
      {keys && <Keys keys={keys} />}
      {end}
    </>
  )
  const inside = (
    <>
      {typeof icon === 'string' ? <Icon name={icon} /> : icon}
      <Text tone="inherit" truncate title={children}>{children}</Text>
      {detail ? <>{' '}<Text size="xs" tone="caption" truncate title={detail}>{detail}</Text><span className="nav-after">{after}</span></> : after}
    </>
  )
  const shared = { ...aria, onClick, className: `nav-item ${detail ? 'has-detail ' : ''}${className}`, 'aria-current': current ? 'page' as const : undefined }
  return to === undefined
    ? <button {...shared} type="button" ref={ref as Ref<HTMLButtonElement>}>{inside}</button>
    : <a {...shared} href={routeHref(to)} ref={ref as Ref<HTMLAnchorElement>}>{inside}</a>
}
