import { Icon } from '../../../icons/Icon.jsx'
import { ProgressRing } from '../ProgressRing/ProgressRing.jsx'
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
export function RelationChip({ type = 'related', issueId, title, progress, onClick, onRemove, className = '' }) {
  const t = RELATION_TYPES[type] || RELATION_TYPES.related
  const name = `${t.label} ${issueId}${title ? ' ' + title : ''}`
  const body = (
    <>
      <span className="relchip-kind"><Icon name={t.icon} className="relchip-icon" />{t.label}</span>
      <span className="relchip-id">{issueId}</span>
      {title && <span className="relchip-title">{title}</span>}
    </>
  )
  return (
    <span className={`relchip is-${type} ${className}`}>
      {onClick
        ? <button type="button" className="relchip-main" onClick={onClick} aria-label={name}>{body}</button>
        : <span className="relchip-main">{body}</span>}
      {progress && <ProgressRing done={progress.done} total={progress.total} size="sm" pill className="relchip-progress" />}
      {onRemove && (
        <button type="button" className="relchip-remove" onClick={onRemove} aria-label={`Remove relation ${t.label} ${issueId}`}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  )
}
