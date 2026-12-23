import type { ReactElement, ReactNode } from 'react'
import { IconButton, PropertyRow } from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'

type OrderLinkProps = { to: string; button?: boolean; name: string; meta: ReactNode; icon: string | ReactElement; end?: ReactNode; remove?: { label: string; onClick: () => void } }

export function OrderLink({ to, button = false, name, meta, icon, end, remove }: OrderLinkProps) {
  return (
    <li className="wo-link">
      <PropertyRow {...(button ? { onClick: () => navigate(to) } : { href: hrefTo(to) })} className="wo-link-open" icon={icon} title={name} trailing={end}>
        <span className="wo-link-name">{name}</span> <span className="wo-link-meta">{meta}</span>
      </PropertyRow>
      {remove && <IconButton size="sm" icon="close" className="wo-link-x" label={remove.label} onClick={remove.onClick} />}
    </li>
  )
}
