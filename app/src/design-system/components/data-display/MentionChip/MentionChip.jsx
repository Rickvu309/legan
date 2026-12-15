// MentionChip: Linear's inline mention. A .35em-radius pill that sits in a line of prose without changing its height:
// a person (avatar and name), an issue (id and title), a project or a document.
import { Icon } from '../../../icons/Icon.jsx'
import { Avatar, usePerson } from '../Avatar/Avatar.jsx'
import './MentionChip.css'

const KIND_ICONS = { issue: 'issue', project: 'project', document: 'docRow' }

export function MentionChip({ kind = 'person', label, id, avatarId, onClick, className = '', ...props }) {
  const person = usePerson(kind === 'person' ? avatarId : undefined)
  const name = label ?? (kind === 'person' ? person?.name : undefined) ?? id
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag {...props} className={`mchip kind-${kind} ${className}`} onClick={onClick} {...(onClick ? { type: 'button' } : {})}>
      {kind === 'person'
        ? (avatarId ? <span className="mchip-lead" aria-hidden="true"><Avatar id={avatarId} size={14} /></span> : <span className="mchip-at" aria-hidden="true">@</span>)
        : <span className="mchip-lead" aria-hidden="true"><Icon name={KIND_ICONS[kind]} size={12} /></span>}
      {kind === 'issue' && id && <span className="mchip-id">{id}</span>}
      {name && !(kind === 'issue' && name === id) && <span className="mchip-label">{name}</span>}
    </Tag>
  )
}
