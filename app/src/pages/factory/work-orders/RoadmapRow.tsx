import { memo, type CSSProperties } from 'react'
import { ActionMenu, Button, ContextMenu, Icon, Tag, Tooltip } from '../../../design-system/index.ts'
import { spanText } from '../phases/phases.ts'
import type { OrderGroup } from './arrange.ts'
import { BlockedTag, blockedWords } from './BoardOrderCard.tsx'
import type { MenuItem } from './menus.tsx'
import { RowMark } from './OrderStage.tsx'
import type { OrderRow } from './row.ts'
import { blockersOf } from './waiting.ts'

export type Side = 'before' | 'after' | null
export type Span = { left: number; width: number }

type FarProps = { side: Side; onFind: () => void }

const Far = ({ side, onFind }: FarProps) => side && (
  <Button kind="ghost" className={`wob-plain wor-far is-${side}`} tabIndex={-1} aria-hidden="true" onClick={event => { event.stopPropagation(); onFind() }}><Icon name={side === 'before' ? 'arrowLeft' : 'arrowRight'} size={12} /></Button>
)

type RowProps = {
  row: OrderRow
  group: OrderGroup
  top: number
  at: number
  of: number
  span: Span | null
  side: Side
  split: boolean
  late: boolean
  open: boolean
  held: boolean
  menu: (row: OrderRow) => MenuItem[]
  onOpen: (key: string) => void
  onFind: (group: OrderGroup) => void
}

const about = (row: OrderRow, late: boolean): string => [!row.why?.startsWith(`${row.words}.`) && row.words, late && 'Late', row.why, !row.why && blockersOf(row).length > 0 && `Blocked by ${blockedWords(row)}`].filter(Boolean).join('. ')

export const RoadmapRow = memo(function RoadmapRow({ row, group, top, at, of, span, side, split, late, open, held, menu, onOpen, onFind }: RowProps) {
  const name = row.name || 'Untitled'
  const tone = { '--bar-tint': `var(--tone-${row.tone}-tint)`, '--bar-text': `var(--tone-${row.tone}-text)` } as CSSProperties
  const opener = <Button kind="ghost" className="wob-plain wob-road-open" dir="auto" aria-label={`${row.key} ${name}`} aria-description={about(row, late)} title={name} onClick={() => onOpen(row.key)}>{name}</Button>
  const named = split || !span
  return (
    <ContextMenu className="wor-row" role="listitem" aria-setsize={of} aria-posinset={at + 1} data-card={row.id} data-in={group.id} data-open={open || undefined} data-held={held || undefined} style={{ top }} items={() => menu(row)} width={240}>
      {named && (
        <div className="wor-name press-row" data-grab="name">
          <RowMark row={row} />{opener}
          {!span && <BlockedTag row={row} short />}
          <span className="wor-key">{row.key}</span>
          <span className="wor-more"><ActionMenu label={`Options for ${row.key}`} tooltip={false} width={240} items={() => menu(row)} /></span>
        </div>
      )}
      {span && (
        <div className="wor-bar" data-grab="bar" aria-hidden={named || undefined} style={{ ...span, ...tone }} onClick={event => { if (!(event.target as Element).closest('button')) onOpen(row.key) }}>
          {named && <Tooltip label={`${row.key} ${name}`}><span className="wor-bar-hit" /></Tooltip>}
          <span className={'wor-bar-in' + (row.tone === 'success' ? '' : ' fac-toned')}>
            <RowMark row={row} />
            {named ? <span className="wor-bar-words">{row.short}</span> : <>{opener}<span className="wor-key">{row.key}</span></>}
            {late && <Tag className="wor-late" tone="danger" icon="clock">Late</Tag>}
            <BlockedTag row={row} short={!named} />
          </span>
        </div>
      )}
      {span && <Far side={side} onFind={() => onFind(group)} />}
    </ContextMenu>
  )
})

type HeadProps = { group: OrderGroup; top: number; current: boolean; span: Span | null; side: Side; split: boolean; open: boolean; onToggle: (group: OrderGroup) => void; onFind: (group: OrderGroup) => void }

export function RoadmapHead({ group, top, current, span, side, split, open, onToggle, onFind }: HeadProps) {
  const { label, phase, rows, done, counted } = group
  const share = counted ? `${done} of ${counted} delivered` : rows.length ? '' : 'No work orders'
  return (
    <div className="wor-head-row" role="listitem" style={{ top }}>
      {(split || !span) && (
        <Button kind="ghost" className="wob-plain wor-group" aria-expanded={open} onClick={() => onToggle(group)}>
          <span className="wor-caret"><Icon name="caretDown" /></span>
          <Icon name="calendar" />
          <span className="wor-group-name" title={label}>{label}</span><span className="sr-only">{[phase && (spanText(phase) || 'No dates'), share].filter(Boolean).map(one => `, ${one}`).join('')}</span>
          {phase && !span && <span className="wor-quiet" aria-hidden="true">No dates</span>}
          {current && <Tag>Current</Tag>}
          <span className="wor-count" aria-hidden="true">{rows.length}</span>
        </Button>
      )}
      {span && (
        <div className="wor-phase" aria-hidden="true" style={span}>
          <span className="wor-phase-done" style={{ transform: `scaleX(${counted ? done / counted : 0})` }} />
          <span className="wor-bar-in">{!split && <b>{label}</b>}<span>{spanText(phase!)}</span><span className="wor-quiet">{share}</span></span>
        </div>
      )}
      {span && <Far side={side} onFind={() => onFind(group)} />}
    </div>
  )
}
