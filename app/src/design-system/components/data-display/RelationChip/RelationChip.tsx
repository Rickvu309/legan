import { useId, type HTMLAttributes, type MouseEventHandler, type Ref } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { useCut } from '../../../hooks/useCut.ts'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
import { ProgressRing } from '../ProgressRing/ProgressRing.tsx'
import { StatusIcon } from '../Status/Status.tsx'
import './RelationChip.css'

export type RelationType = 'parent' | 'blocks' | 'blocked-by' | 'related' | 'duplicate'

export interface RelationTypeInfo {
  label: string
  icon: string | null
}

export interface RelationProgress {
  done: number
  total: number
}

export interface RelationChipProps extends HTMLAttributes<HTMLElement> {
  type?: RelationType
  issueId: string
  title?: string
  status?: string
  progress?: RelationProgress
  onClick?: MouseEventHandler<HTMLButtonElement>
  onRemove?: MouseEventHandler<HTMLButtonElement>
  className?: string
  ref?: Ref<HTMLButtonElement>
}

export const RELATION_TYPES: Record<RelationType, RelationTypeInfo> = {
  parent: { label: 'Sub-issue of', icon: null },
  blocks: { label: 'Blocks', icon: 'arrowRight' },
  'blocked-by': { label: 'Blocked by', icon: 'priorityUrgent' },
  related: { label: 'Related to', icon: 'link' },
  duplicate: { label: 'Duplicate of', icon: 'copy' },
}

export function RelationChip({ type = 'related', issueId, title, status, progress, onClick, onRemove, className = '', ...props }: RelationChipProps) {
  const t = RELATION_TYPES[type] || RELATION_TYPES.related
  const kindId = useId()
  const [titleRef, cut] = useCut<HTMLSpanElement>()
  const body = (
    <>
      {status && <StatusIcon status={status} />}
      <span className="relchip-id">{issueId}</span>
      {title && <span ref={titleRef} className="relchip-title">{title}</span>}
    </>
  )
  return (
    <span className={`relchip is-${type} ${className}`}>
      <span className="relchip-kind" id={kindId}>{t.icon && <Icon name={t.icon} size={14} className="relchip-icon" />}{t.label}</span>
      <Tooltip label={cut ? title : ''}>{onClick
        ? <button type="button" className="relchip-main" aria-describedby={kindId} {...props} onClick={onClick}>{body}</button>
        : <span className="relchip-main" {...props}>{body}</span>}</Tooltip>
      {progress && <ProgressRing done={progress.done} total={progress.total} pill className="relchip-progress" />}
      {onRemove && (
        <button type="button" className="relchip-remove" onClick={onRemove} aria-label={`Remove relation ${t.label} ${issueId}`}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  )
}
