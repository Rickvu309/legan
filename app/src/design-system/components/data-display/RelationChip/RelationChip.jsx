import { useId } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { ProgressRing } from '../ProgressRing/ProgressRing.jsx'
import { StatusIcon } from '../Status/Status.jsx'
import './RelationChip.css'

export const RELATION_TYPES = {
  parent: { label: 'Sub-issue of', icon: null },
  blocks: { label: 'Blocks', icon: 'arrowRight' },
  'blocked-by': { label: 'Blocked by', icon: 'priorityUrgent' },
  related: { label: 'Related to', icon: 'link' },
  duplicate: { label: 'Duplicate of', icon: 'copy' },
}

export function RelationChip({ type = 'related', issueId, title, status, progress, onClick, onRemove, className = '', ...props }) {
  const t = RELATION_TYPES[type] || RELATION_TYPES.related
  const kindId = useId()
  const body = (
    <>
      {status && <StatusIcon status={status} />}
      <span className="relchip-id">{issueId}</span>
      {title && <span className="relchip-title">{title}</span>}
    </>
  )
  return (
    <span className={`relchip is-${type} ${className}`}>
      <span className="relchip-kind" id={kindId}>{t.icon && <Icon name={t.icon} size={14} className="relchip-icon" />}{t.label}</span>
      {onClick
        ? <button type="button" className="relchip-main" aria-describedby={kindId} {...props} onClick={onClick}>{body}</button>
        : <span className="relchip-main" {...props}>{body}</span>}
      {progress && <ProgressRing done={progress.done} total={progress.total} pill className="relchip-progress" />}
      {onRemove && (
        <button type="button" className="relchip-remove" onClick={onRemove} aria-label={`Remove relation ${t.label} ${issueId}`}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  )
}
