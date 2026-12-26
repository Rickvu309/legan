import { memo, type ReactNode } from 'react'
import type { Label, WorkOrderGrouping } from '../../../../../shared/index.ts'
import { ActionMenu, BoardCard, ContextMenu, PriorityIcon, priorityLabel, ProgressRing, Tag, Tooltip } from '../../../design-system/index.ts'
import type { MenuItem } from './menus.tsx'
import { typeLabel, type BlockerRef, type OrderRow } from './row.ts'
import { blockerWords } from './waiting.ts'
import { settled } from './rows.ts'
import { RowMark } from './OrderStage.tsx'
import './orders-icons.ts'

const PULL_TONES = { open: 'progress', merged: 'review', closed: 'neutral' } as const
const PULL_ICONS = { open: 'woPullOpen', merged: 'woPullMerged', closed: 'woPullClosed' } as const
const MOST_LABELS = 3

export const blockersOf = (row: OrderRow): readonly BlockerRef[] => settled(row) ? [] : row.waitsFor

export const blockedWords = (row: OrderRow): string => blockersOf(row).map(blockerWords).join(', ')

export const StageTag = ({ row }: { row: OrderRow }) => (
  <Tag tone={row.tone} iconNode={<RowMark row={row} />}>
    {row.short === row.words ? row.words : <><span aria-hidden="true">{row.short}</span><span className="sr-only">{row.words}</span></>}
  </Tag>
)

export function BlockedTag({ row, short = false }: { row: OrderRow; short?: boolean }) {
  if (row.why) return <Tooltip label={row.why}><Tag className="wob-blocked-by" icon="clock">{short ? <>In line<span className="sr-only">. {row.why}</span></> : <span className="wob-blocker-name">{row.why}</span>}</Tag></Tooltip>
  const [first, ...others] = blockersOf(row)
  if (!first) return null
  return (
    <Tooltip label={`Blocked by ${blockedWords(row)}`}>
      <Tag className="wob-blocked-by" tone="danger" icon="woBlocked">
        {short ? <>Blocked<span className="sr-only"> by {blockedWords(row)}</span></> : (
          <span className="wob-blocker"><span className="wob-blocker-name">Blocked by {first.name}</span><span className="wob-blocker-key">{first.key}{others.length > 0 && ` +${others.length}`}</span></span>
        )}
      </Tag>
    </Tooltip>
  )
}

export const PullTag = ({ row: { pull } }: { row: OrderRow }) => pull && (
  <Tooltip label={`Pull request ${pull.number}, ${pull.state}`}>
    <a className="wob-card-pull" href={pull.url} target="_blank" rel="noreferrer" aria-label={`Pull request ${pull.number}, ${pull.state}`}>
      <Tag tone={PULL_TONES[pull.state]} icon={PULL_ICONS[pull.state]}>#{pull.number}</Tag>
    </a>
  </Tooltip>
)

type CardProps = {
  row: OrderRow
  by: WorkOrderGrouping
  group: string
  labels: ReadonlyMap<string, Label>
  open: boolean
  held: boolean
  at: number
  of: number
  menu: (row: OrderRow) => MenuItem[]
  onOpen: (key: string) => void
}

const LabelDots = ({ own }: { own: readonly Label[] }) => (
  <Tooltip label={own.map(one => one.name).join(', ')}>
    <span className="wob-labels">
      {own.slice(0, MOST_LABELS).map(one => <span key={one.id} className="wo-dot" style={{ background: one.color }} />)}
      {own.length > MOST_LABELS && <span aria-hidden="true">+{own.length - MOST_LABELS}</span>}
      <span className="sr-only">Labels: {own.map(one => one.name).join(', ')}</span>
    </span>
  </Tooltip>
)

function chipsOf({ row, by, group, labels }: Pick<CardProps, 'row' | 'by' | 'group' | 'labels'>): ReactNode {
  const own = row.labels.flatMap(id => { const one = labels.get(id); return one && !(by === 'label' && id === group) ? [one] : [] })
  const facts = [
    (by !== 'stage' || row.stage === 'closed') && <StageTag key="stage" row={row} />,
    by !== 'priority' && row.priority !== 'none' && (
      <Tooltip key="priority" label={`${priorityLabel(row.priority)} priority`}><span className="wob-priority" role="img" aria-label={`${priorityLabel(row.priority)} priority`}><PriorityIcon priority={row.priority} /></span></Tooltip>
    ),
    row.type !== 'build' && <Tag key="type">{typeLabel(row.type)}</Tag>,
    own.length > 0 && <LabelDots key="labels" own={own} />,
    row.children.total > 0 && <Tooltip key="children" label={`${row.children.done} of ${row.children.total} child work orders delivered`}><ProgressRing done={row.children.done} total={row.children.total} size="sm" /></Tooltip>,
    row.pull && <PullTag key="pull" row={row} />,
  ].filter(Boolean)
  const blocked = !!row.why || blockersOf(row).length > 0
  return (facts.length > 0 || blocked) && <>{facts.length > 0 && <div className="wob-facts">{facts}</div>}{blocked && <BlockedTag row={row} />}</>
}

export const BoardOrderCard = memo(function BoardOrderCard({ row, by, group, labels, open, held, at, of, menu, onOpen }: CardProps) {
  const chips = chipsOf({ row, by, group, labels })
  return (
    <ContextMenu className="wob-card" role="listitem" data-card={row.id} data-in={group} data-grab="" data-held={held || undefined} items={() => menu(row)} width={240} aria-setsize={of} aria-posinset={at}>
      <BoardCard id={row.key} title={row.name || 'Untitled'} wrap selected={open} onClick={() => onOpen(row.key)}
        {...(by !== 'assignee' && row.assignee && { assignee: row.assignee })} chips={chips || null} />
      <span className="wob-card-more" data-beside={by !== 'assignee' && row.assignee ? '' : undefined}>
        <ActionMenu label={`Options for ${row.key}`} tooltip={false} width={240} items={() => menu(row)} />
      </span>
    </ContextMenu>
  )
})
