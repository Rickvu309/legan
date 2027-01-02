import type { ReactElement, ReactNode } from 'react'
import { Button, Icon, IconButton } from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'

type OrderLinkProps = { to: string; button?: boolean; name: string; meta: ReactNode; icon: string | ReactElement; end?: ReactNode; remove?: { label: string; onClick: () => void } }

export function OrderLink({ to, button = false, name: title, meta, icon, end, remove }: OrderLinkProps) {
  const name = title || 'Untitled'
  const inside = <>
    <span className="wo-link-icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
    <span className="wo-link-text"><span className="wo-link-name">{name}</span> <span className="wo-link-meta">{meta}</span></span>
    {end && <span className="wo-link-end">{end}</span>}
  </>
  return (
    <li className="wo-link">
      {button ? <Button kind="ghost" className="wo-link-open press-row" title={name} onClick={() => navigate(to)}>{inside}</Button> : <a className="wo-link-open press-row" href={hrefTo(to)} title={name}>{inside}</a>}
      {remove && <IconButton size="sm" icon="close" className="wo-link-x" label={remove.label} onClick={remove.onClick} />}
    </li>
  )
}
