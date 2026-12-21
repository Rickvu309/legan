import { useState } from 'react'
import { Icon } from '../../icons/Icon.tsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.tsx'
import './DiffView.css'

export type DiffLineType = 'add' | 'remove' | 'context'
export type DiffFileStatus = 'modified' | 'added' | 'deleted'

export interface DiffLine {
  type: DiffLineType
  oldNum?: number
  newNum?: number
  text?: string
}

export interface DiffHunk {
  header?: string
  lines?: DiffLine[]
}

export interface DiffViewProps {
  filename: string
  status?: DiffFileStatus
  additions?: number
  deletions?: number
  hunks?: DiffHunk[]
  collapsible?: boolean
  defaultOpen?: boolean
  className?: string
}

const SIGN: Record<DiffLineType, string> = { add: '+', remove: '-', context: ' ' }
const STATUS_LABEL: Record<DiffFileStatus, string> = { modified: 'Modified', added: 'Added', deleted: 'Deleted' }

export function DiffView({ filename, status = 'modified', additions, deletions, hunks = [], collapsible = true, defaultOpen = true, className = '' }: DiffViewProps) {
  const [open, setOpen] = useState(defaultOpen)
  const lines = hunks.flatMap(h => h.lines || [])
  const plus = additions ?? lines.filter(l => l.type === 'add').length
  const minus = deletions ?? lines.filter(l => l.type === 'remove').length
  const shown = !collapsible || open

  const headInner = (
    <>
      {collapsible && <Icon name="chevronDown" className={'diffv-chev chev' + (open ? '' : ' shut')} />}
      <Icon name="file" className="diffv-file-icon" />
      <span className="diffv-name">{filename}</span>
      <span className={`diffv-status is-${status}`}>{STATUS_LABEL[status]}</span>
      <span className="diffv-counts">
        {plus > 0 && <span className="diffv-plus">+{plus}</span>}
        {minus > 0 && <span className="diffv-minus">-{minus}</span>}
      </span>
    </>
  )

  const body = (
    <div className="diffv-body" role="table" tabIndex={0} aria-label={`Changes in ${filename}`}>
      {hunks.map((h, hi) => (
        <div key={hi} role="rowgroup" className="diffv-hunk">
          {h.header && <div role="row" className="diffv-hunk-head"><span role="cell">{h.header}</span></div>}
          {(h.lines || []).map((l, li) => (
            <div key={li} role="row" className={`diffv-line is-${l.type}`}>
              <span role="cell" className="diffv-num">{l.type === 'add' ? '' : l.oldNum}</span>
              <span role="cell" className="diffv-num">{l.type === 'remove' ? '' : l.newNum}</span>
              <span role="cell" className="diffv-sign" aria-hidden="true">{SIGN[l.type]}</span>
              <span role="cell" className="diffv-text">{l.text || '​'}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  )

  return (
    <section className={`diffv${shown ? ' open' : ''} ${className}`}>
      {collapsible
        ? <button type="button" className="diffv-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>{headInner}</button>
        : <div className="diffv-head">{headInner}</div>}
      {collapsible ? <Collapse open={open}>{body}</Collapse> : body}
    </section>
  )
}
