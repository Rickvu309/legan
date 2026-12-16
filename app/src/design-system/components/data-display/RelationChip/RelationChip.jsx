import { Icon } from '../../../icons/Icon.jsx'
import { ProgressRing } from '../ProgressRing/ProgressRing.jsx'
import { StatusIcon } from '../Status/Status.jsx'
import './RelationChip.css'

// Linear's issue relations: the "Sub-issue of AIR-82 …" line under an issue title, and the Blocks, Blocked by, Related and Duplicate rows.
export const RELATION_TYPES = {
  parent: { label: 'Sub-issue of', icon: 'issue' },
  blocks: { label: 'Blocks', icon: 'arrowRight' },
  'blocked-by': { label: 'Blocked by', icon: 'priorityUrgent' },
  related: { label: 'Related to', icon: 'link' },
  duplicate: { label: 'Duplicate of', icon: 'copy' },
}

// progress: { done, total } shows the parent's sub-issue ring (0/3), as Linear does next to "Sub-issue of".
// status: the related issue's status, drawn before its ID. Like Linear, "Sub-issue of" has no icon of its own.
export function RelationChip({ type = 'related', issueId, title, status, progress, onClick, onRemove, className = '', ...props }) {
  const t = RELATION_TYPES[type] || RELATION_TYPES.related
  const body = (
    <>
      <span className="relchip-kind">{type !== 'parent' && <Icon name={t.icon} className="relchip-icon" />}{t.label}</span>
      {status && <StatusIcon status={status} size={14} />}
      <span className="relchip-id">{issueId}</span>
      {title && <span className="relchip-title">{title}</span>}
    </>
  )
  return (
    <span className={`relchip is-${type} ${className}`}>
      {onClick
        ? <button type="button" className="relchip-main" {...props} onClick={onClick}>{body}</button>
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
