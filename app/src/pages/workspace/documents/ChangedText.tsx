import type { MouseEvent, ReactNode } from 'react'
import type { Block } from '../../../../../shared/index.ts'
import { Checkbox, Icon, StatusIcon } from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { diffWords } from './docDiff.ts'
import { nextNumber, numericColumns } from './docxText.ts'
import './editorIcons.ts'
import './Editor.css'
import { useDesignView } from './DesignView.tsx'
import { canOpen, linkedName } from './documentState.ts'
import { RunText } from './HistoryParts.tsx'
import { openLink } from './links.ts'
import { StillPicture } from './PictureBlock.tsx'
import { blockRuns, sliceRuns, textOf, type Run } from './richText.ts'
import { cellRuns } from './tableCells.ts'

type Row =
  | { state: 'same'; item: Block }
  | { state: 'changed'; change: string; before: Block; after: Block }
  | { state: 'added'; change: string; after: Block }
  | { state: 'removed'; change: string; before: Block }

type State = Row['state']
type Table = Extract<Block, { type: 'table' }>
type Mark = { 'data-block'?: string; 'data-change'?: string; 'data-state'?: State; 'data-active'?: ''; onClick?: (event: MouseEvent<HTMLElement>) => void }
type Drawn = { key: string; block: Block; before: Block | null; state: State; mark: Mark; number: number; aside: ReactNode }
type Frame = (text: ReactNode, drawn: Pick<Drawn, 'key' | 'mark' | 'number' | 'aside'>) => ReactNode

type ChangedTextProps = {
  rows: readonly Row[]
  active?: string | null
  onPick?: (change: string) => void
  aside?: (change: string) => ReactNode
  frame?: Frame
}

const WORDS: readonly string[] = ['p', 'h', 'li', 'ol', 'check', 'quote', 'callout']

const runsOf = (block: Block): Run[] => 'text' in block ? blockRuns(block) : block.type === 'picture' && block.alt ? [{ text: block.alt }] : []
const levelOf = (block: Block): number => block.type === 'h' ? block.level ?? 2 : 0
const doneOf = (block: Block): boolean => block.type === 'check' && block.done

function inPlace(before: Block, after: Block): boolean {
  if (before.type !== after.type || levelOf(before) !== levelOf(after) || doneOf(before) !== doneOf(after)) return false
  if (before.type === 'table' && after.type === 'table') return before.rows.length === after.rows.length && before.rows.every((row, r) => row.length === after.rows[r]?.length) && JSON.stringify(before.rows) !== JSON.stringify(after.rows)
  if (before.type === 'picture' && after.type === 'picture') return before.file === after.file
  return WORDS.includes(after.type) && textOf(runsOf(before)) !== textOf(runsOf(after))
}

function Edge({ text, runs, draw }: { text: string; runs: Run[]; draw: (runs: Run[]) => ReactNode }) {
  const start = text.length - text.trimStart().length, end = text.trimEnd().length
  if (end <= start) return draw(runs)
  return <>{text.slice(0, start)}{draw(sliceRuns(runs, start, end))}{text.slice(end)}</>
}

function Words({ state, before, after }: { state: State; before: Run[]; after: Run[] }) {
  if (state === 'added') return <ins><RunText runs={after} /></ins>
  if (state === 'removed') return <del><RunText runs={after} /></del>
  if (state === 'same') return <RunText runs={after} />
  const at = { old: 0, now: 0 }
  return diffWords(textOf(before), textOf(after)).map((part, i) => {
    const { length } = part.text
    if (part.kind === 'del') return <Edge key={i} text={part.text} runs={sliceRuns(before, at.old, at.old += length)} draw={runs => <del><RunText runs={runs} /></del>} />
    const runs = sliceRuns(after, at.now, at.now += length)
    if (part.kind === 'ins') return <Edge key={i} text={part.text} runs={runs} draw={own => <ins><RunText runs={own} /></ins>} />
    at.old += part.before?.length ?? length
    return <RunText key={i} runs={runs} />
  })
}

const kept = (event: MouseEvent<HTMLElement>): boolean => !(event.target as Element).closest('a, button') && getSelection()?.isCollapsed !== false

function drawnOf(rows: readonly Row[], { active, onPick, aside }: ChangedTextProps, counts: (block: Block) => boolean): Drawn[] {
  let old = 0, now = 0
  return rows.flatMap((row): Drawn[] => {
    const change = row.state === 'same' ? null : row.change
    const mark = (state: State, id: string | null): Mark => ({
      ...(id !== null && { 'data-block': id }),
      ...(change !== null && {
        'data-change': change, 'data-state': state, ...(change === active && { 'data-active': '' as const }),
        ...(onPick && { onClick: (event: MouseEvent<HTMLElement>) => { if (kept(event)) onPick(change) } }),
      }),
    })
    const draw = (state: State, block: Block, before: Block | null, id: string | null): Drawn => {
      const wasNumbered = state !== 'added' && counts(before ?? block), isNumbered = state !== 'removed' && counts(block)
      if (state !== 'added') old = wasNumbered ? nextNumber(old, { ...(before ?? block), type: 'ol' }) : 0
      if (state !== 'removed') now = isNumbered ? nextNumber(now, { ...block, type: 'ol' }) : 0
      return { key: `${state}-${block.id}`, block, before, state, mark: mark(state, id), number: state === 'removed' ? old : now, aside: change !== null && id !== null ? aside?.(change) : null }
    }
    if (row.state === 'same') return [draw('same', row.item, null, row.item.id)]
    if (row.state === 'added') return [draw('added', row.after, null, row.after.id)]
    if (row.state === 'removed') return [draw('removed', row.before, null, row.before.id)]
    if (inPlace(row.before, row.after)) return [draw('changed', row.after, row.before, row.before.id)]
    return [draw('removed', row.before, null, row.before.id), draw('added', row.after, null, null)]
  })
}

function TableText({ block, before, state, mark, aside }: Drawn & { block: Table }) {
  const runs = cellRuns(block), old = before?.type === 'table' ? cellRuns(before) : null
  const numeric = numericColumns(block.rows)
  return (
    <div className="ed-table-wrap ed-node" {...mark}>
      <div className="ed-table-scroll table-fade">
        <table className="ed-table" style={{ minWidth: (block.rows[0]?.length ?? 1) * 91 }}>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>{row.map((_, c) => (
                <td key={c} className={r === 0 ? 'wx-head' : undefined} data-number={numeric[c] ? '' : undefined}>
                  <div className="ws-b ed-cell"><Words state={state} before={old?.(r, c) ?? []} after={runs(r, c)} /></div>
                </td>
              ))}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {aside}
    </div>
  )
}

function LinkText({ block, state, mark, aside }: Drawn & { block: Extract<Block, { type: 'issue' | 'doc' }> }) {
  const issue = useStore(s => block.type === 'issue' ? s.issues.find(one => one.id === block.ref) : undefined)
  const readable = useStore(s => block.type === 'issue' || canOpen(s, block.ref))
  const document = useStore(s => block.type === 'doc' ? linkedName(s, block) : '')
  const path = `/${block.type === 'issue' ? 'issue' : 'document'}/${block.ref}`
  const name = block.type === 'issue' ? issue?.title || 'Issue' : document
  const text = <span>{state === 'added' ? <ins>{name}</ins> : state === 'removed' ? <del>{name}</del> : name}</span>
  return (
    <div className="ws-linkblock ed-node" {...mark}>
      {readable ? <a href={hrefTo(path)} onClick={openLink(path, navigate)}>
        <Icon name={block.type === 'issue' ? 'issue' : 'docRow'} />{issue && <StatusIcon status={issue.status} />}{block.type === 'issue' && <span className="wx-id">{block.ref}</span>}
        {text}
      </a> : <span className="wx-gone"><Icon name="docRow" />{text}</span>}
      {aside}
    </div>
  )
}

function CodeText({ block, state, mark, aside }: Drawn & { block: Extract<Block, { type: 'code' }> }) {
  const { label, preview } = useDesignView(block.text)
  const runs: Run[] = [{ text: block.text }]
  return (
    <div className="ed-code ed-node" {...mark}>
      <div className="ed-code-bar">{label}</div>
      {preview ?? <div className="ed-code-body">
        <div className="ed-code-gutter" aria-hidden="true">{block.text.split('\n').map((_, i) => <div key={i}>{i + 1}</div>)}</div>
        <div className="ws-b wx-code"><Words state={state} before={runs} after={runs} /></div>
      </div>}
      {aside}
    </div>
  )
}

function PictureText({ block, before, state, mark, aside }: Drawn & { block: Extract<Block, { type: 'picture' }> }) {
  const after = runsOf(block), old = before ? runsOf(before) : []
  const words = state === 'added' && !after.length ? <ins>Picture added</ins> : state === 'removed' && !after.length ? <del>Picture removed</del>
    : (after.length > 0 || old.length > 0) && <Words state={state} before={old} after={after} />
  return <figure className="ed-picture ed-node" {...mark}><StillPicture picture={block}>{words && <figcaption>{words}</figcaption>}</StillPicture>{aside}</figure>
}

function BlockText(drawn: Drawn) {
  const { block, before, state, mark, number, aside } = drawn
  if (block.type === 'table') return <TableText {...drawn} block={block} />
  if (block.type === 'issue' || block.type === 'doc') return <LinkText {...drawn} block={block} />
  if (block.type === 'picture') return <PictureText {...drawn} block={block} />
  if (block.type === 'code') return <CodeText {...drawn} block={block} />
  const text = <Words state={state} before={before ? runsOf(before) : []} after={runsOf(block)} />
  switch (block.type) {
    case 'h': {
      const level = levelOf(block)
      const Heading = level === 3 ? 'h3' : 'h2'
      return <Heading className={`ws-b wx-h wx-h${level} ed-head` + (level === 2 ? ' type-editor-heading' : '')} {...mark}>{text}{aside}</Heading>
    }
    case 'li': return <div className="ws-li-row li ed-list" {...mark}><div className="ws-b type-reading li">{text}</div>{aside}</div>
    case 'ol': return <div className="ws-li-row ol ed-list" {...mark}><span className="wx-num">{number}. </span><div className="ws-b type-reading ol">{text}</div>{aside}</div>
    case 'check': return (
      <div className="ws-check ed-list" {...mark}>
        <Checkbox disabled checked={block.done} label="Done" />
        <div className={'ws-b type-reading check' + (block.done ? ' wx-done' : '')}>{text}</div>{aside}
      </div>
    )
    case 'quote': return <div className="ed-quote ed-text" {...mark}><div className="ws-b type-reading wx-quote">{text}</div>{aside}</div>
    case 'callout': return (
      <div className="ed-callout ed-node" {...mark}>
        <span className="ed-callout-icon" aria-hidden="true"><Icon name="edCallout" size={16} /></span>
        <div className="ws-b type-reading wx-callout">{text}</div>{aside}
      </div>
    )
    default: return <p className="ws-b type-reading p ed-text" {...mark}>{text}{aside}</p>
  }
}

export function ChangedText(props: ChangedTextProps) {
  const { rows, frame } = props
  const drawn = drawnOf(rows, props, block => !!frame || block.type === 'ol')
  if (frame) return drawn.map(({ key, block, before, state, mark, number, aside }) => frame(<Words state={state} before={before ? runsOf(before) : []} after={runsOf(block)} />, { key, mark, number, aside }))
  return <div className="ws-editor">{drawn.map(one => <BlockText {...one} key={one.key} />)}<div className="ws-editor-tail" aria-hidden="true" /></div>
}
