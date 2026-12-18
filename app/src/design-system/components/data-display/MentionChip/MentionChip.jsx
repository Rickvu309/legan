import { Icon } from '../../../icons/Icon.jsx'
import { Avatar, usePerson } from '../Avatar/Avatar.jsx'
import './MentionChip.css'

const KIND_ICONS = { issue: 'issue', project: 'project', document: 'docRow' }

export function MentionChip({ kind: kindProp = 'person', variant, label, id, avatarId, onClick, className = '', ...props }) {
  const kind = variant ?? kindProp
  const person = usePerson(kind === 'person' ? avatarId : undefined)
  const name = label ?? (kind === 'person' ? person?.name : undefined) ?? id
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag {...props} className={`mchip kind-${kind} ${className}`} onClick={onClick} {...(onClick ? { type: 'button' } : {})}>
      {kind === 'person'
        ? (avatarId ? <span className="mchip-lead" aria-hidden="true"><Avatar id={avatarId} size={14} /></span> : <span className="mchip-at" aria-hidden="true">@</span>)
        : <span className="mchip-lead" aria-hidden="true"><Icon name={KIND_ICONS[kind]} size={14} /></span>}
      {kind === 'issue' && id && <span className="mchip-id">{id}</span>}
      {name && !(kind === 'issue' && name === id) && <span className="mchip-label">{name}</span>}
    </Tag>
  )
}
