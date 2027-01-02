import { useId, useLayoutEffect, useMemo, useState } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import type { Block as DocBlock } from '../../../../../shared/index.ts'
import { Dialog, Icon, IconButton, Toggle, reduced } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { blockText } from './docDiff.ts'
import type { BlockEntry } from './docDiff.ts'
import { linkedName } from './documentState.ts'
import { numericColumns } from './docxText.ts'
import { StillPicture } from './PictureBlock.tsx'
import { safeHref, toHtml } from './richText.ts'
import type { Run } from './richText.ts'
import { cellRuns } from './tableCells.ts'
import { diffTables, type CellChange } from './tableChange.ts'
import './DocHistory.css'

export function RunText({ runs }: { runs: Run[] }) {
  const open = (e: MouseEvent<HTMLSpanElement>) => {
    const href = safeHref((e.target as Element).closest('a')?.getAttribute('href'))
    if (!href) return
    e.preventDefault()
    window.open(href.startsWith('#') ? location.pathname + href : href, '_blank', 'noopener,noreferrer')
  }
  return <span onClick={open} dangerouslySetInnerHTML={{ __html: toHtml(runs) }} />
}

type TextProps = { entry: BlockEntry; highlight: boolean }

const markedParts = (parts: CellChange['parts']) => parts.map((part, i) => part.kind === 'ins' ? <ins key={i}>{part.text}</ins>
  : part.kind === 'del' ? <del key={i}>{part.text}</del> : part.text)

export function Text({ entry, highlight }: TextProps) {
  return entry.kind !== 'changed' || !highlight ? blockText(entry.block) : markedParts(entry.parts)
}

const LISTS: readonly string[] = ['li', 'ol', 'check']
const kindOfBlock = (b: DocBlock) => b.type === 'h' ? 'h' + (b.level || 2) : LISTS.includes(b.type) ? 'list' : b.type

const ROLES: { [kind in BlockEntry['kind']]?: string } = { added: 'insertion', removed: 'deletion' }

const isAmount = (text: string) => numericColumns([['', ''], ['', text]])[1]

type TableBlock = Extract<DocBlock, { type: 'table' }>

function TableText({ block, was }: { block: TableBlock; was?: TableBlock | undefined }) {
  const numeric = numericColumns(block.rows), runs = cellRuns(block)
  const rows = useMemo(() => was ? diffTables(was.rows, block.rows)
    : block.rows.map((row, r) => row.map((text, column) => ({ kind: 'same' as const, row: r, column, text, parts: [] }))), [was, block])
  return (
    <div className="ws-vh-table-scroll table-fade" role="group" aria-label="Table" tabIndex={0}>
      <table className="ws-vh-table"><tbody>{rows.map((row, r) => (
        <tr key={r}>{row.map((cell, c) => {
          const Cell = r ? 'td' : 'th'
          return <Cell key={c} data-number={cell.kind !== 'removed' && numeric[cell.column] ? '' : undefined} data-amount={cell.kind !== 'changed' && isAmount(cell.text) ? '' : undefined}>
            {cell.kind === 'same' ? cell.text && <RunText runs={runs(cell.row, cell.column)} /> : markedParts(cell.parts.filter(part => part.text))}
          </Cell>
        })}</tr>
      ))}</tbody></table>
    </div>
  )
}

function LinkText({ block }: { block: Extract<DocBlock, { type: 'issue' | 'doc' }> }) {
  const name = useStore(s => linkedName(s, block))
  return <span className="ws-vh-link"><Icon name={block.type === 'issue' ? 'issue' : 'docRow'} />{name}</span>
}

type BlockProps = { entry: BlockEntry; highlight: boolean; number: number | undefined; change: number | undefined; active: boolean }

function Block({ entry, highlight, number, change, active }: BlockProps) {
  const b = entry.block
  const mark = highlight && entry.kind !== 'same' ? ' is-' + (entry.kind === 'moved' ? 'changed' : entry.kind) : ''
  const props = { className: 'ws-vh-b wx-' + kindOfBlock(b) + mark + (active ? ' is-active' : ''), 'data-change': change, role: highlight ? ROLES[entry.kind] : undefined }
  if (b.type === 'table') return <div {...props}><TableText block={b} was={highlight && entry.kind === 'changed' ? entry.was : undefined} /></div>
  if (b.type === 'issue' || b.type === 'doc') return <div {...props}><LinkText block={b} /></div>
  if (b.type === 'picture') {
    return <div {...props}><figure className="ed-picture"><StillPicture picture={b} version={entry.pictureVersion} />{(b.alt || entry.kind === 'changed') && <figcaption><Text entry={entry} highlight={highlight} /></figcaption>}</figure></div>
  }
  const text = <Text entry={entry} highlight={highlight} />
  if (b.type === 'h') return <div {...props}><h2 className={(b.level || 2) === 2 ? 'type-editor-heading' : undefined}>{text}</h2></div>
  const lead = b.type === 'li' ? <span className="ws-vh-dot" /> : b.type === 'ol' ? <span className="ws-vh-num">{number === undefined ? '' : number + '.'}</span>
    : b.type === 'check' ? <span className={'ws-vh-check' + (b.done ? ' done' : '')}>{b.done && <Icon name="check" />}</span> : null
  return <div {...props}><p className={'type-reading' + (lead ? ' ws-vh-item' : '')}>{lead}<span>{text}</span></p></div>
}

const MARKS = '[data-change], .dr-slide[data-changed], .dr-slide[data-removed]'

function scrollToChange(root: HTMLElement | null, i: number) {
  root?.querySelectorAll(MARKS)[i]?.scrollIntoView({ block: 'center', behavior: reduced() ? 'instant' : 'smooth' })
}

type BlocksProps = { entries: readonly BlockEntry[]; highlight: boolean; numbers: readonly (number | undefined)[]; at: number; from?: number }

export function Blocks({ entries, highlight, numbers, at, from = 0 }: BlocksProps) {
  let next = from
  return entries.map((entry, i) => {
    const change = highlight && entry.kind !== 'same' ? next++ : undefined
    return <Block key={entry.kind + i} entry={entry} highlight={highlight} number={numbers[i]} change={change} active={change === at} />
  })
}

type ChangeStepsProps = { total: number; at: number; moved?: boolean | undefined; onGo: (at: number) => void }

export function ChangeSteps({ total, at, moved, onGo }: ChangeStepsProps) {
  return (
    <>
      <span className="ws-vh-count" aria-live="polite">{total ? at + 1 : 0}<span> of {total}{moved && ', moved'}</span></span>
      <IconButton icon="chevronDown" className="ws-vh-up" label="Previous change" disabled={at <= 0} onClick={() => onGo(at - 1)} />
      <IconButton icon="chevronDown" label="Next change" disabled={at >= total - 1} onClick={() => onGo(at + 1)} />
    </>
  )
}

type HistoryPaneProps = {
  title: ReactNode
  label: string
  total: number
  moved?: ((at: number) => boolean) | undefined
  shown: unknown
  highlight: boolean
  setHighlight: (on: boolean) => void
  pane: RefObject<HTMLDivElement | null>
  head: ReactNode
  restore?: ReactNode
  children: (at: number) => ReactNode
}

export function HistoryPane({ title, label, total, moved, shown, highlight, setHighlight, pane, head, restore, children }: HistoryPaneProps) {
  const toggleId = useId()
  const [step, setStep] = useState(0)
  const at = Math.min(step, Math.max(total - 1, 0))
  useLayoutEffect(() => {
    setStep(0)
    if (!pane.current) return
    pane.current.scrollTop = 0
  }, [shown]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (i: number) => {
    setStep(i)
    scrollToChange(pane.current, i)
  }
  return (
    <div className="ws-vh-main">
      {head}
      <div className="ws-vh-doc" ref={pane} tabIndex={0} role="region" aria-label={label}>
        {title}
        {children(at)}
      </div>
      <div className="ws-vh-bar" role="toolbar" aria-label="History">
        <Toggle id={toggleId} size="lg" checked={highlight} onChange={setHighlight} />
        <label htmlFor={toggleId}>Highlight changes</label>
        <ChangeSteps total={total} at={at} moved={moved?.(at)} onGo={go} />
        {restore}
      </div>
    </div>
  )
}

type HistoryDialogProps = { label: string; title: ReactNode; className?: string; onClose: () => void; initialFocus?: RefObject<HTMLElement | null> | undefined; children: ReactNode }

export function HistoryDialog({ label, title, className = '', onClose, initialFocus, children }: HistoryDialogProps) {
  return (
    <Dialog className={'ws-vh' + (className && ' ' + className)} width={1020} top={59} onClose={onClose} label={label} initialFocus={initialFocus}
      title={<span className="ws-vh-head">{title}</span>}>
      {children}
    </Dialog>
  )
}

type HistoryRailProps = { label: string; onMove: (step: number) => void; children: ReactNode }

export function HistoryRail({ label, onMove, children }: HistoryRailProps) {
  return (
    <div className="ws-vh-rail" role="listbox" aria-label={label} onKeyDown={e => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
      e.preventDefault()
      const list = e.currentTarget
      onMove(e.key === 'ArrowDown' ? 1 : -1)
      requestAnimationFrame(() => list.querySelector<HTMLElement>('[aria-selected=true]')?.focus())
    }}>
      {children}
    </div>
  )
}

type HistoryRowProps = { picked: boolean; chosen: RefObject<HTMLButtonElement | null>; autosave?: boolean; onPick: () => void; children: ReactNode }

export function HistoryRow({ picked, chosen, autosave, onPick, children }: HistoryRowProps) {
  return (
    // oxlint-disable-next-line outtrue/no-rebuilt-primitives
    <button role="option" aria-selected={picked} tabIndex={picked ? 0 : -1} ref={picked ? chosen : undefined}
      className={'ws-vh-rev' + (autosave ? ' is-autosave' : '')} onClick={onPick}>
      {children}
    </button>
  )
}
