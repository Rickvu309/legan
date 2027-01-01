import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent, FocusEvent, FormEvent, KeyboardEvent, MouseEvent, RefObject } from 'react'
import type { Block, BlockType, PictureBlock, TableBlock as ChartBlock } from '../../../../../shared/index.ts'
import { ActionMenu, Button, Checkbox, ContextMenu, Icon, IconButton, Input, Menu, Popover, StatusIcon, copyWithToast, toast } from '../../../design-system/index.ts'
import { available } from '../../../lib/available.ts'
import { askBeforeClosing } from '../../../lib/closing/askBeforeClosing.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { uid, useStore } from '../../../lib/store.ts'
import {
  ZWSP, blockHtml, blockRuns, concatRuns, hasMark, hasMarkdown, holdsOtherPictures, htmlToBlocks, inlineMarkdown, inlineRule, linkAt, markdownToBlocks,
  marksAt, normalizeHref, parseInline, safeHref, setMark, sliceRuns, textOf, toHtml, withRuns, withText,
} from './richText.ts'
import { indentLines, replaceText } from './codeEdit.ts'
import type { CodeEdit } from './codeEdit.ts'
import { nextNumber, numericColumns } from './docxText.ts'
import type { MarkKey, Marks, PastedBlock, Run, Table } from './richText.ts'
import { cellAt, cellId, cellRuns, cellsOf, tabbedCells, withBlock, withCell, withColumn, withRow } from './tableCells.ts'
import { asSlideTable, documentTableActions, opensCellMenu } from './documentTable.ts'
import type { Press } from './documentTable.ts'
import { cellItems } from './tableActions.ts'
import { canOpen, documentRole, linkedName } from './documentState.ts'
import { openLink } from './links.ts'
import { carried, pressedOrBefore } from './caretCarry.ts'
import type { Field } from './caretCarry.ts'
import { AskSelection } from './AskSelection.tsx'
import { openDocumentLink } from './documentLink.ts'
import { OpenLink } from './OpenLink.tsx'
import { createEditHistory, historyAction, type HistoryStep } from './editHistory.ts'
import { kindName, textKind, useReportedControls, type EditorControls, type EditorView, type TextKind } from './editorControls.ts'
import { PictureFigure, type PictureHandlers } from './PictureBlock.tsx'
import { ReportChart } from './ReportChart.tsx'
import { documentLanguage, type DocumentLanguage } from './documentLanguage.ts'
import { looksLikePicture } from './pictureFile.ts'
import { filled, isLocal, isUnkept, isWaiting, pictureWords, sentOf, withWaiting } from './pictures.ts'
import { holdEdits } from './openEdits.ts'
import { usePictureUploads } from './pictureUploads.ts'
import './editorIcons.ts'
import { useDesignView } from './DesignView.tsx'
import './Editor.css'

type EdBlock = { id: string; type: BlockType | 'cell'; chartKind?: ChartBlock['chartKind']; text?: string; html?: string; level?: number; done?: boolean; start?: number; rows?: string[][]; cellHtml?: (string | null)[][]; ref?: string; by?: string; file?: string; alt?: string; width?: number; height?: number }
type Kind = { type: BlockType | 'cell'; level?: number; done?: boolean }
type Pos = 'start' | 'end' | number
type Sel = { start: number; end: number; collapsed: boolean }
type SlashItem = { id: string; label: string; icon: string; to?: Kind }
type Slash = { id: string; q: string; i?: number }
type LinkAt = { id: string; text: string; start: number; end: number; href: string; rect: DOMRect }
type Handlers = {
  input: (b: EdBlock, el: HTMLDivElement, native: InputEvent) => void
  key: (e: KeyboardEvent<HTMLDivElement>, b: EdBlock, el: HTMLDivElement) => void
  paste: (e: ClipboardEvent<HTMLDivElement>, b: EdBlock) => void
  blur: (b: EdBlock, el: HTMLDivElement) => void
  replace: (b: EdBlock) => void
  reshape: (table: EdBlock, row: number, column: number) => void
  remove: (id: string) => void
  openPage: (path: string) => void
}
type Register = (id: string, el: HTMLDivElement | null) => void

export const newBlock = (type: BlockType = 'p', text = '', extra?: { done?: boolean }) => ({ id: uid('b'), type, text, ...extra }) as Block
const TEXTUAL: string[] = ['p', 'h', 'li', 'ol', 'check', 'quote', 'callout', 'code']
const levelOf = (b: EdBlock | Kind) => b.level || 2

const SLASH: SlashItem[] = [
  { id: 'legan', label: 'Ask Legan to draft', icon: 'vessel' },
  { id: 'h1', label: 'Heading 1', icon: 'edH1', to: { type: 'h', level: 1 } },
  { id: 'h2', label: 'Heading 2', icon: 'edH2', to: { type: 'h' } },
  { id: 'h3', label: 'Heading 3', icon: 'edH3', to: { type: 'h', level: 3 } },
  { id: 'li', label: 'Bulleted list', icon: 'edBullets', to: { type: 'li' } },
  { id: 'ol', label: 'Numbered list', icon: 'edNumbers', to: { type: 'ol' } },
  { id: 'checklist', label: 'Checklist', icon: 'checkSel', to: { type: 'check' } },
  { id: 'quote', label: 'Quote', icon: 'quote', to: { type: 'quote' } },
  { id: 'code', label: 'Code block', icon: 'edCode', to: { type: 'code' } },
  { id: 'design', label: 'Design preview', icon: 'edCode' },
  { id: 'callout', label: 'Callout', icon: 'edCallout', to: { type: 'callout' } },
  { id: 'table', label: 'Table', icon: 'iTable' },
  { id: 'picture', label: 'Picture', icon: 'picture' },
  { id: 'issue', label: 'Link an issue', icon: 'issue' },
  { id: 'doc', label: 'Link a document', icon: 'docRow' },
]

const BLOCK_RULES: [RegExp, Kind][] = [
  [/^# $/, { type: 'h', level: 1 }], [/^## $/, { type: 'h' }], [/^#{3,6} $/, { type: 'h', level: 3 }],
  [/^[-*+] $/, { type: 'li' }], [/^\d+[.)] $/, { type: 'ol' }], [/^\[ ?\] $/, { type: 'check' }], [/^\[[xX]\] $/, { type: 'check', done: true }],
  [/^> $/, { type: 'quote' }], [/^```$/, { type: 'code' }],
]

function blockShortcut(e: KeyboardEvent): Kind | null | undefined {
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.altKey && !e.shiftKey) {
    const n = /^Digit([0-3])$/.exec(e.code)?.[1]
    if (n) return n === '0' ? { type: 'p' } : { type: 'h', level: Number(n) }
  }
  const byCode: Record<string, Kind> = { Digit7: { type: 'check' }, Digit8: { type: 'li' }, Digit9: { type: 'ol' }, Backslash: { type: 'code' } }
  if (mod && e.shiftKey && !e.altKey) return byCode[e.code]
  if (e.altKey && e.shiftKey && !mod && e.code === 'Period') return { type: 'quote' }
  return null
}

function retype<B extends EdBlock>(b: B, { type, level, done }: Kind): B {
  const { level: _level, done: _done, start: _start, ...rest } = b
  const next: EdBlock = { ...rest, type }
  if (type === 'h' && level && level !== 2) next.level = level
  if (type === 'check') next.done = !!done
  if (type === 'code') delete next.html
  return next as B
}

const visible = (s: string) => s.replaceAll(ZWSP, '').length
function textNodes(el: HTMLElement) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const out: Text[] = []
  while (walk.nextNode()) out.push(walk.currentNode as Text)
  return out
}
function textBefore(el: HTMLElement, node: Node, offset: number) {
  const range = document.createRange()
  range.selectNodeContents(el)
  range.setEnd(node, offset)
  return range.toString()
}
const offsetIn = (el: HTMLElement, node: Node, offset: number) => visible(textBefore(el, node, offset))
function selectionIn(el: HTMLElement | null | undefined): Sel | null {
  const sel = getSelection()!
  if (!el || !sel.rangeCount || !el.contains(sel.anchorNode)) return null
  const r = sel.getRangeAt(0)
  const start = offsetIn(el, r.startContainer, r.startOffset), end = offsetIn(el, r.endContainer, r.endOffset)
  return { start, end, collapsed: start === end }
}
function pointAt(el: HTMLElement, offset: number): [Node, number] {
  const nodes = textNodes(el)
  let left = offset
  for (const n of nodes) {
    const count = visible(n.data)
    if (left <= count) {
      let i = 0, seen = 0
      while (i < n.data.length && seen < left) { if (n.data[i] !== ZWSP) seen++; i++ }
      return [n, i]
    }
    left -= count
  }
  const last = nodes[nodes.length - 1]
  return last ? [last, last.data.length] : [el, el.childNodes.length]
}
function rangeOf(el: HTMLElement, start: number, end: number) {
  const range = document.createRange()
  range.setStart(...pointAt(el, start))
  range.setEnd(...pointAt(el, end))
  return range
}
function select(el: HTMLElement | null | undefined, start: number, end = start) {
  if (!el) return
  el.focus()
  const sel = getSelection()!
  sel.removeAllRanges()
  sel.addRange(rangeOf(el, start, end))
}
function placeCaret(el: HTMLElement | null | undefined, pos: Pos) {
  if (!el) return
  const length = visible(el.textContent)
  select(el, pos === 'start' ? 0 : typeof pos === 'number' ? Math.min(pos, length) : length)
}
function caretAfterPlaceholder(el: HTMLElement) {
  for (const n of textNodes(el)) {
    const i = n.data.indexOf(ZWSP)
    if (i < 0) continue
    el.focus()
    const range = document.createRange()
    range.setStart(n, i + 1)
    const sel = getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    return
  }
}
const placeholderAt = (runs: Run[], at: number, marks: Marks) => toHtml(concatRuns(sliceRuns(runs, 0, at), [{ ...marks, text: ZWSP }], sliceRuns(runs, at)))
function typingMarks(el: HTMLElement, runs: Run[], at: number): Marks {
  const shown = parseInline(el.innerHTML, { keepZwsp: true })
  const z = textOf(shown).indexOf(ZWSP)
  return z >= 0 && visible(textOf(shown).slice(0, z)) === at ? marksAt(shown, z + 1) : marksAt(runs, at)
}
const codeDom = (text: string) => text + (text.endsWith('\n') ? '\n' : '')
const codeText = (el: HTMLElement) => el.textContent.replace(/\n$/, '')
function codeSelection(el: HTMLElement | null | undefined): { start: number; end: number } | null {
  const sel = getSelection()
  if (!el || !sel?.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return null
  const r = sel.getRangeAt(0)
  return { start: textBefore(el, r.startContainer, r.startOffset).length, end: textBefore(el, r.endContainer, r.endOffset).length }
}
function revealCodeCaret(el: HTMLElement) {
  const lines = el.textContent.slice(0, codeSelection(el)?.end ?? 0).split('\n')
  el.previousElementSibling?.children[lines.length - 1]?.scrollIntoView({ block: 'nearest' })
  if (!lines.at(-1)) { el.scrollLeft = 0; return }
  const caret = getSelection()!.getRangeAt(0).getBoundingClientRect(), box = el.getBoundingClientRect()
  el.scrollLeft += Math.max(0, caret.right + 16 - box.right) - Math.max(0, box.left - caret.left)
}
function dropPlaceholder(el: HTMLElement) {
  for (const n of textNodes(el)) {
    const i = n.data.indexOf(ZWSP)
    if (i >= 0 && n.data.length > 1) n.deleteData(i, 1)
  }
}
const TIDY = new Set(['B', 'I', 'U', 'S', 'CODE', 'A'])
const tidy = (el: HTMLElement) => !el.textContent.includes(' ') && [...el.querySelectorAll('*')].every(n =>
  TIDY.has(n.tagName) && n.attributes.length === (n.tagName === 'A' ? 1 : 0) && (n.tagName !== 'A' || n.hasAttribute('href')))

const CHANGED = 'Changed by Legan'
const LINE_HINT = 'Type / for commands'

type EditableProps = { b: EdBlock; className: string; ph?: string; hint?: string; label: string; reg: Register; readOnly?: boolean | undefined; on: Handlers; plain?: boolean; changed?: boolean; outer?: boolean; list?: string | undefined; option?: string | undefined }

const Editable = memo(function Editable({ b, className, ph, hint, label, reg, readOnly, on, plain, changed, outer, list, option }: EditableProps) {
  const ref = useRef<HTMLDivElement>(null)
  const html = plain ? null : blockHtml(b)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (plain) { if (el.textContent !== codeDom(b.text || '')) el.textContent = codeDom(b.text || ''); return }
    if (toHtml(parseInline(el.innerHTML)) !== html) el.innerHTML = html ?? ''
  }, [html, plain, b.text])
  return (
    <div ref={el => { ref.current = el; reg(b.id, el) }} className={'ws-b ' + className} data-ph={ph} data-hint={readOnly ? undefined : hint} data-block={b.type === 'cell' ? undefined : b.id}
      data-changed={changed && outer ? '' : undefined} aria-description={changed ? CHANGED : undefined}
      contentEditable={readOnly ? 'false' : plain ? 'plaintext-only' : 'true'} suppressContentEditableWarning tabIndex={readOnly ? undefined : 0} role={list ? 'combobox' : 'textbox'}
      aria-expanded={list ? true : undefined} aria-autocomplete={list ? 'list' : undefined} aria-controls={list} aria-activedescendant={option}
      aria-multiline={list ? undefined : plain ? 'true' : 'false'} aria-label={label} aria-readonly={readOnly || undefined} spellCheck={plain ? false : undefined}
      onInput={readOnly ? undefined : e => on.input(b, e.currentTarget, e.nativeEvent as InputEvent)}
      onKeyDown={readOnly ? undefined : e => { if (!e.nativeEvent.isComposing && e.keyCode !== 229) on.key(e, b, e.currentTarget) }}
      onPaste={readOnly ? undefined : e => on.paste(e, b)}
      onBlur={readOnly ? undefined : e => on.blur(b, e.currentTarget)} />
  )
})

type CodeBlockProps = { b: EdBlock; reg: Register; readOnly?: boolean | undefined; on: Handlers; changed: boolean }

const CodeBlock = memo(function CodeBlock({ b, reg, readOnly, on, changed }: CodeBlockProps) {
  const { label, preview } = useDesignView(b.text || '')
  const lines = (b.text || '').split('\n').length
  return (
    <div className="ed-code ed-node" data-block={preview ? b.id : undefined} data-changed={changed ? '' : undefined}>
      <div className="ed-code-bar">
        {label}
        <IconButton icon="copy" label="Copy code" size="sm" onClick={() => copyWithToast(b.text || '', 'Code copied')} />
        {!readOnly && <><i className="ed-code-sep" /><IconButton icon="trash" label="Remove code block" size="sm" onClick={() => on.remove(b.id)} /></>}
      </div>
      {preview ?? <div className="ed-code-body">
        <div className="ed-code-gutter" aria-hidden="true">{Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}</div>
        <Editable b={b} plain className="wx-code" label="Code" reg={reg} readOnly={readOnly} on={on} changed={changed} />
      </div>}
    </div>
  )
})

const cellBlock = (table: string, row: number, column: number, runs: Run[]): EdBlock => withRuns({ id: cellId(table, row, column), type: 'cell' as const }, runs)

function pastedRuns(pasted: PastedBlock[]): Run[] {
  const lines = pasted.flatMap(p => (p.type === 'table' ? cellsOf(p).map(row => concatRuns(...row.flatMap((cell, i) => (i ? [[{ text: ' ' }], cell] : [cell])))) : [p.type === 'code' ? [{ text: p.text }] : p.type === 'picture' ? (p.alt ? [{ text: p.alt }] : []) : p.runs]))
  return concatRuns(...lines.flatMap((line, i) => (i ? [[{ text: '\n' }], line] : [line])))
}

type CellProps = { id: string; html: string; head: boolean; label: string; reg: Register; readOnly?: boolean | undefined; on: Handlers }

const Cell = memo(function Cell({ id, html, head, ...rest }: CellProps) {
  const b = withRuns({ id, type: 'cell' as const }, parseInline(html))
  return <Editable {...rest} b={b} className="ed-cell" {...(head && !rest.readOnly ? { ph: 'Column' } : {})} />
})

type TableBlockProps = { b: EdBlock; reg: Register; on: Handlers; readOnly?: boolean | undefined; changed: boolean }

const TableBlock = memo(function TableBlock({ b, reg, on, readOnly, changed }: TableBlockProps) {
  const table = b as EdBlock & Table
  const runs = cellRuns(table)
  const numeric = numericColumns(b.rows!)
  const press = useRef<Press | null>(null)
  const [stood, setStood] = useState<{ row: number; column: number } | null>(null)
  const selected = (cell: HTMLElement) => selectionIn(cell)?.collapsed === false
  const itemsAt = (row: number, column: number) => cellItems(asSlideTable(table), documentTableActions(table, on.reshape), row - 1, column)
  const itemsOver = (e: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, row: number, column: number) => opensCellMenu({
    keyboard: e.type === 'keydown', pointer: (e.nativeEvent as Partial<PointerEvent>).pointerType, press: press.current,
    selected: selected(e.currentTarget), link: !!(e.target as Element).closest('a'),
  }) ? itemsAt(row, column) : null
  const leave = (e: FocusEvent<HTMLElement>) => {
    const to = e.relatedTarget as HTMLElement | null
    if (to && !e.currentTarget.contains(to) && (to.isContentEditable || to.matches('input:not([type="checkbox"], [type="radio"], [type="file"]), textarea'))) setStood(null)
  }
  return (
    <div data-block={b.id} onBlur={leave} className="ed-table-wrap ed-node" data-changed={changed ? '' : undefined} aria-description={changed ? CHANGED : undefined}>
      <div className="ed-table-scroll table-fade">
        <table className="ed-table" style={{ minWidth: table.rows[0]!.length * 91 }}>
          <tbody>
            {b.rows!.map((row, r) => (
              <tr key={r}>{row.map((_, c) => (
                <ContextMenu as="td" key={c} disabled={!!readOnly} className={r === 0 ? 'wx-head' : ''} data-number={numeric[c] ? '' : undefined} items={e => itemsOver(e, r, c)}
                  onFocus={() => setStood({ row: r, column: c })} onPointerDown={e => { press.current = { pointer: e.pointerType, selected: selected(e.currentTarget) } }}>
                  <Cell id={cellId(b.id, r, c)} html={toHtml(runs(r, c))} head={r === 0} label={`Row ${r + 1}, column ${c + 1}`} reg={reg} readOnly={readOnly} on={on} />
                </ContextMenu>
              ))}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="ed-table-tools">
          <button onClick={() => on.replace(withRow(table))}>Add row</button>
          <button onClick={() => on.replace(withColumn(table))}>Add column</button>
          <ActionMenu label="Row and column" align="start" width={220} items={() => (stood ? itemsAt(Math.min(stood.row, table.rows.length - 1), Math.min(stood.column, table.rows[0]!.length - 1)) : [])}>
            <Button kind="ghost" size="sm" disabled={!stood}>Row and column<Icon name="caretDown" /></Button>
          </ActionMenu>
          <button onClick={() => on.remove(b.id)}>Remove table</button>
        </div>
      )}
    </div>
  )
})

type LinkBlockProps = { b: EdBlock; on: Handlers; readOnly?: boolean | undefined; changed: boolean }

const LinkBlock = memo(function LinkBlock({ b, on, readOnly, changed }: LinkBlockProps) {
  const mark = { 'data-changed': changed ? '' : undefined, 'aria-description': changed ? CHANGED : undefined }
  const issues = useStore(s => s.issues)
  const name = useStore(s => b.type === 'doc' ? linkedName(s, { type: 'doc', ref: b.ref! }) : '')
  const readable = useStore(s => b.type === 'doc' && canOpen(s, b.ref!))
  if (b.type === 'issue') {
    const i = issues.find(x => x.id === b.ref)
    return (
      <div data-block={b.id} className="ws-linkblock ed-node" {...mark}>
        <a href={hrefTo('/issue/' + b.ref)} onClick={openLink('/issue/' + b.ref, on.openPage)}><Icon name="issue" />{i && <StatusIcon status={i.status} />}<span className="wx-id">{b.ref}</span><span>{i?.title || 'Issue'}</span></a>
        {!readOnly && <IconButton size="xs" icon="close" aria-label="Remove link" onClick={() => on.remove(b.id)} />}
      </div>
    )
  }
  return (
    <div data-block={b.id} className="ws-linkblock ed-node" {...mark}>
      {readable ? <a href={hrefTo('/document/' + b.ref)} onClick={openLink('/document/' + b.ref, on.openPage)}><Icon name="docRow" /><span>{name}</span></a> : <span className="wx-gone"><Icon name="docRow" /><span>{name}</span></span>}
      {!readOnly && <IconButton size="xs" icon="close" aria-label="Remove link" onClick={() => on.remove(b.id)} />}
    </div>
  )
})

type LinkFieldProps = { at: LinkAt; onApply: (href: string | null) => void; onClose: () => void }

function LinkField({ at, onApply, onClose }: LinkFieldProps) {
  const [value, setValue] = useState(at.href)
  const [invalid, setInvalid] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!value.trim()) return onApply(null)
    const href = normalizeHref(value)
    if (href) onApply(href)
    else setInvalid(true)
  }
  return (
    <Popover anchor={at.rect} onClose={onClose} label="Link" className="ed-link" width={320}>
      <form onSubmit={submit}>
        <Input autoFocus bare value={value} aria-invalid={invalid || undefined} aria-label="Link" placeholder="Paste or type a link…"
          onChange={e => { setValue(e.target.value); setInvalid(false) }} />
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        {at.href && <button type="button" onClick={() => onApply(null)}>Remove</button>}
      </form>
    </Popover>
  )
}

type Props = {
  documentId?: RefObject<string | null | undefined>
  initial: Block[]
  pictureVersion?: Parameters<typeof PictureFigure>[0]['version']
  incoming?: Block[] | undefined
  pressed?: RefObject<boolean> | undefined
  onChange?: ((blocks: Block[]) => void) | undefined
  onAskLegan?: (() => void) | undefined
  onAskAbout?: ((picked: { blockId: string | null; text: string; blocks: Block[] }) => void) | undefined
  onOpenPage?: ((path: string) => void) | undefined
  readOnly?: boolean | undefined
  language?: DocumentLanguage | undefined
  placeholder?: string | undefined
  changed?: ReadonlySet<string> | undefined
  marksArrived?: boolean | undefined
  takesPictures?: boolean
  controls?: ((controls: EditorControls | null) => void) | undefined
}

export function Editor({ documentId, initial, pictureVersion, incoming, pressed, onChange, onAskLegan, onAskAbout, onOpenPage = navigate, readOnly, language, placeholder = 'Type / for commands', changed, marksArrived = false, takesPictures = true, controls }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [blocks, setBlocks] = useState<EdBlock[]>(initial.length ? initial : [newBlock()])
  const [slash, setSlash] = useState<Slash | null>(null)
  const [picker, setPicker] = useState<{ id: string; kind: string } | null>(null)
  const [link, setLink] = useState<LinkAt | null>(null)
  const refs = useRef<Record<string, HTMLElement | null>>({})
  const focusReq = useRef<{ id: string; pos: Pos; end?: number; pending?: string; reveal?: boolean } | null>(null)
  const carry = useRef<{ before: Field[]; id: string; sel: Sel; sure: boolean } | null>(null)
  const lastRule = useRef<{ id: string; before: EdBlock; caret: number; after: number; table?: EdBlock; made?: EdBlock[] } | null>(null)
  const compositions = useRef(0)
  const slashList = useRef<HTMLDivElement>(null)
  const slashBox = useRef<HTMLDivElement>(null)
  const slashId = useId()
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)

  const [history] = useState(() => createEditHistory<EdBlock>())
  const fileInput = useRef<HTMLInputElement>(null)
  const pictureAt = useRef<string | null>(null)
  const pictures = usePictureUploads(() => latest.current.arrived())
  const unkept = isUnkept(blocks, pictures.uploads)
  useEffect(() => (unkept ? askBeforeClosing(() => true) : undefined), [unkept])
  const missing = blocks.filter(isWaiting)
  const picture = !missing.length ? null : missing.some(block => pictures.uploads[block.id]?.state === 'failed') ? 'failed' : 'uploading'
  useLayoutEffect(() => {
    if (!documentId || !picture) return undefined
    const { promise, resolve } = Promise.withResolvers<void>()
    const release = holdEdits({ id: () => documentId.current, flush() {}, picture: picture === 'failed' ? null : promise })
    return () => { release(); resolve() }
  }, [documentId, picture])
  const show = (wanted: EdBlock[]) => { const next = filled(wanted, pictures.stored); setBlocks(next); onChange?.(sentOf(next) as Block[]) }
  const commit = (next: EdBlock[], separate = false, from = blocks, composition: number | null = null) => {
    history.note(from, next, separate, composition)
    show(next)
  }
  const arrived = () => {
    const next = filled(blocks, pictures.stored)
    if (next === blocks) return
    if (sentOf(next).length === sentOf(blocks).length) setBlocks(next)
    else show(next)
  }
  const [reg] = useState(() => (id: string, el: HTMLElement | null) => { refs.current[id] = el })
  const focus = (id: string, pos: Pos, extra?: { end?: number; pending?: string; reveal?: boolean }) => { focusReq.current = { id, pos, ...extra } }
  const shownFields = (): Field[] => {
    const ids = new Map(Object.entries(refs.current).map(([id, el]) => [el, id]))
    return [...root.current?.querySelectorAll<HTMLElement>('[contenteditable]') ?? []].flatMap(el => {
      const id = ids.get(el)
      return id ? [{ id, text: el.textContent.replaceAll(ZWSP, '') }] : []
    })
  }
  useLayoutEffect(() => {
    const c = carry.current
    if (!c) return
    carry.current = null
    const after = shownFields()
    const start = carried(c.before, after, { field: c.id, offset: c.sel.start }, !c.sel.collapsed)
    const end = c.sel.collapsed ? start : carried(c.before, after, { field: c.id, offset: c.sel.end })
    if (start && end?.field === start.field) return select(refs.current[start.field], start.offset, end.offset)
    if (!c.sure && refs.current[c.id]) return select(refs.current[c.id], c.sel.start, c.sel.end)
    const near = pressedOrBefore(c.before, after, c.id)
    if (near) placeCaret(refs.current[near], 'end')
  })
  useLayoutEffect(() => {
    const f = focusReq.current
    if (!f) return
    focusReq.current = null
    const el = refs.current[f.id]
    if (!el) return
    if (f.pending != null) { el.innerHTML = f.pending; caretAfterPlaceholder(el) }
    else if (f.end != null) select(el, f.pos as number, f.end)
    else placeCaret(el, f.pos)
    if (f.reveal) revealCodeCaret(el)
  })

  const adopted = useRef(incoming)
  useLayoutEffect(() => {
    if (!incoming || incoming === adopted.current) return
    adopted.current = incoming
    const next = withWaiting<EdBlock>(incoming.length ? incoming : [newBlock()], blocks)
    const kept = new Set(next.map(b => b.id))
    const active = Object.keys(refs.current).find(id => refs.current[id] && refs.current[id] === document.activeElement)
    const keeps = (id: string) => kept.has(cellAt(id)?.table ?? id)
    const sure = !!pressed?.current
    const sel = active ? selectionIn(refs.current[active]) : null
    if (sel && active) carry.current = { before: shownFields(), id: active, sel, sure }
    lastRule.current = null
    history.clear()
    setBlocks(next)
    setSlash(open => (open && kept.has(open.id) ? open : null))
    setPicker(open => (open && kept.has(open.id) ? open : null))
    const sameTable = (id: string) => JSON.stringify(blocks.find(b => b.id === id)) === JSON.stringify(next.find(b => b.id === id))
    setLink(open => { const table = open && cellAt(open.id)?.table; return open && (table ? sameTable(table) : keeps(open.id)) ? open : null })
  }, [incoming])

  const idx = (id: string) => blocks.findIndex(b => b.id === id)
  const fieldOf = (id: string): EdBlock | undefined => {
    const at = cellAt(id)
    if (!at) return blocks.find(b => b.id === id)
    const table = blocks.find(b => b.id === at.table)
    return table?.rows?.[at.row]?.[at.column] === undefined ? undefined : cellBlock(at.table, at.row, at.column, cellRuns(table as EdBlock & Table)(at.row, at.column))
  }
  const withField = (id: string, nb: EdBlock) => {
    const at = cellAt(id)
    return blocks.map(b => (at && b.id === at.table ? withCell(b as EdBlock & Table, at.row, at.column, blockRuns(nb)) : b.id === id ? nb : b))
  }
  const replace = (id: string, nb: EdBlock) => commit(withField(id, nb))
  const reshape = (table: EdBlock, row: number, column: number) => {
    commit(blocks.map(b => (b.id === table.id ? table : b)), true)
    focus(cellId(table.id, row, column), 'end')
  }
  const editCode = (b: EdBlock, { text, start, end }: CodeEdit) => {
    const from = visible(text.slice(0, start)), to = visible(text.slice(0, end))
    if (text === (b.text || '')) return select(refs.current[b.id], from, to)
    commit(withField(b.id, { ...b, text }), true)
    focus(b.id, from, { end: to, reveal: start === end })
  }
  const writable = (b: EdBlock) => TEXTUAL.includes(b.type) && (b.type !== 'code' || !!refs.current[b.id])
  const remove = (id: string) => {
    const i = idx(id)
    const rest = blocks.filter(b => b.id !== id)
    const next: EdBlock[] = rest.length ? rest : [newBlock()]
    const near = (fits: (b: EdBlock) => boolean) => next.slice(i).find(fits) ?? next.slice(0, i).findLast(fits)
    const to = near(writable) ?? near(b => b.type === 'table' && !b.chartKind)
    commit(next)
    if (to) focus(writable(to) ? to.id : cellId(to.id, 0, 0), next.indexOf(to) < i ? 'end' : 'start')
  }

  const slashItems = slash ? SLASH.filter(s => (takesPictures || s.id !== 'picture') && (onAskLegan || s.id !== 'legan') && s.label.toLowerCase().includes(slash.q.toLowerCase())) : []
  const slashActive = slash ? Math.min(slash.i ?? 0, Math.max(0, slashItems.length - 1)) : 0
  useLayoutEffect(() => {
    const list = slashList.current, item = list?.querySelector<HTMLElement>('.active')
    if (!item || !list) return
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop - 4
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 4
  }, [slash, slashActive])
  const slashOn = slash && slashItems.length ? slash.id : null
  useLayoutEffect(() => { if (slashOn) slashBox.current?.scrollIntoView({ block: 'nearest' }) }, [slashOn])

  const pick = (item: SlashItem | undefined, b: EdBlock) => {
    setSlash(null)
    if (!item) return
    if (item.to) { replace(b.id, retype(withText(b, ''), item.to)); focus(b.id, 'start') }
    else if (item.id === 'design') {
      const text = '<!doctype html><html data-design><head><title>New screen — Default</title>\n<style>body{font:16px system-ui;padding:24px}</style></head>\n<body><h2>New screen</h2><p>Choose Code to edit this design.</p></body></html>'
      const after = newBlock()
      commit(blocks.flatMap<EdBlock>(x => x.id === b.id ? [{ id: b.id, type: 'code', text }, after] : [x]))
      focus(after.id, 'start')
    } else if (item.id === 'table') {
      const t: EdBlock = { id: b.id, type: 'table', rows: [['', '', ''], ['', '', ''], ['', '', '']] }
      const after = newBlock()
      commit(blocks.flatMap<EdBlock>(x => (x.id === b.id ? [t, after] : [x])))
      focus(after.id, 'start')
    } else if (item.id === 'picture') { replace(b.id, withText(b, '')); focus(b.id, 'start'); choosePictures(b.id) } else if (item.id === 'legan') { replace(b.id, withText(b, '')); focus(b.id, 'start'); onAskLegan?.() }
    else { replace(b.id, withText(b, '')); setPicker({ id: b.id, kind: item.id }) }
  }

  const choosePictures = (at: string) => {
    pictureAt.current = at
    fileInput.current?.click()
  }

  const addPictures = (files: Iterable<File>, at: string | null) => {
    const picked = [...files].filter(looksLikePicture)
    if (!picked.length) {
      toast('Only pictures can go here', { tone: 'error' })
      return
    }
    const made = picked.map((): EdBlock => ({ id: uid('b'), type: 'picture', file: '', alt: '', width: 640, height: 480 }))
    const found = at === null ? -1 : idx(at)
    const i = found < 0 ? blocks.length - 1 : found
    const here = blocks[i]!
    const blank = here.type === 'p' && !here.text
    const below = blank ? here : blocks[i + 1]
    const next = below && writable(below) ? below : newBlock()
    commit([...blocks.slice(0, blank ? i : i + 1), ...made, ...(next === below ? [] : [next]), ...blocks.slice(blank ? i : i + 1)])
    focus(next.id, 'start')
    made.forEach((block, n) => pictures.start(block.id, picked[n]!))
  }

  const leavePicture = (id: string, way: 'up' | 'down') => {
    const i = idx(id)
    const to = way === 'up' ? blocks.slice(0, i).findLast(writable) : blocks.slice(i + 1).find(writable)
    if (to) placeCaret(refs.current[to.id], way === 'up' ? 'end' : 'start')
  }

  const convert = (b: EdBlock, to: Kind) => {
    const same = b.type === to.type && (to.type !== 'h' || levelOf(b) === (to.level || 2))
    const sel = selectionIn(refs.current[b.id])
    replace(b.id, retype(b, same ? { type: 'p' } : to))
    focus(b.id, sel ? sel.start : 'end')
  }

  const toggleMark = (b: EdBlock, el: HTMLElement, sel: Sel, key: Exclude<MarkKey, 'href'>) => {
    const runs = blockRuns(b)
    if (sel.collapsed) {
      const marks = typingMarks(el, runs, sel.start)
      if (marks[key]) delete marks[key]
      else marks[key] = 1
      el.innerHTML = placeholderAt(runs, sel.start, marks)
      caretAfterPlaceholder(el)
      return
    }
    replace(b.id, withRuns(b, setMark(runs, sel.start, sel.end, key, !hasMark(runs, sel.start, sel.end, key))))
    focus(b.id, sel.start, { end: sel.end })
  }

  const openLinkField = (b: EdBlock, el: HTMLElement, sel: Sel, around: ReturnType<typeof linkAt>) => {
    const [start, end] = sel.collapsed ? around! : [sel.start, sel.end]
    setLink({ id: b.id, text: b.text ?? '', start, end, href: around?.[2] || '', rect: rangeOf(el, start, end).getBoundingClientRect() })
  }

  const goBack = (way: HistoryStep) => {
    const to = history[way](blocks)
    if (!to) return
    lastRule.current = null
    setSlash(null)
    show(to.blocks)
    const at = to.id && refs.current[to.id] ? selectionIn(refs.current[to.id]) : null
    const table = to.blocks.find(b => b.id === to.id && b.rows && !b.chartKind)
    if (!table) { if (to.id) focus(to.id, at ? at.end : 'end'); return }
    const active = Object.keys(refs.current).find(id => refs.current[id] === document.activeElement) ?? ''
    const cell = cellAt(active), inside = to.blocks.find(b => b.id === (cell?.table ?? active))
    if (inside && (!cell || inside.rows?.[cell.row]?.[cell.column] !== undefined)) return
    const { row, column } = cell?.table === table.id ? cell : { row: 0, column: 0 }
    focus(cellId(table.id, Math.min(row, table.rows!.length - 1), Math.min(column, table.rows![0]!.length - 1)), 'end')
  }

  const composing = useRef<EventTarget | null>(null)
  const shortcut = useRef<HistoryStep | null>(null)
  const takeStep = (way: HistoryStep, target: EventTarget | null) => {
    const rule = lastRule.current
    goBack(way)
    if (way === 'undo' && rule && (rule.table ? rule.made === blocks : refs.current[rule.id] === target)) focus(rule.before.id, rule.caret)
  }
  const historyKey = (e: KeyboardEvent): boolean => {
    composing.current = null
    const action = historyAction(e.nativeEvent, true)
    if (!action || action === 'cancel') return false
    e.preventDefault()
    shortcut.current = action
    takeStep(action, e.currentTarget)
    return true
  }
  useLayoutEffect(() => {
    const editor = root.current
    if (!editor || readOnly) return
    const beforeInput = (event: InputEvent) => {
      const field = event.target instanceof Element && event.target.matches('.ws-b[contenteditable], .ed-picture-words input')
      const action = historyAction(event, field, composing.current === event.target, shortcut.current)
      if (!action) return
      event.preventDefault()
      shortcut.current = null
      if (action !== 'cancel') latest.current.takeStep(action, event.target)
    }
    const release = () => { shortcut.current = null }
    editor.addEventListener('beforeinput', beforeInput)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', release)
    return () => {
      editor.removeEventListener('beforeinput', beforeInput)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', release)
    }
  }, [readOnly])

  const caret = useRef<{ id: string; sel: Sel } | null>(null)
  const place = (): { b: EdBlock; sel: Sel } | null => {
    const at = caret.current
    const b = at && fieldOf(at.id)
    if (b) {
      const length = (b.text || '').length
      return { b, sel: { ...at.sel, start: Math.min(at.sel.start, length), end: Math.min(at.sel.end, length) } }
    }
    const last = blocks.findLast(writable)
    const end = (last?.text || '').length
    return last ? { b: last, sel: { start: end, end, collapsed: true } } : null
  }
  const wordAround = (text: string, at: number): Sel | null => {
    const start = at - (/(?<!\S)\S*$/.exec(text.slice(0, at))?.[0].length ?? 0), end = at + (/^\S*/.exec(text.slice(at))?.[0].length ?? 0)
    return end > start ? { start, end, collapsed: false } : null
  }
  const viewNow = (): EditorView => {
    const at = caret.current
    const b = at && fieldOf(at.id)
    const base = { canUndo: history.canUndo, canRedo: history.canRedo }
    const el = at && refs.current[at.id]
    if (!b || !el) return { ...base, kind: null, marks: [], link: false, plain: false }
    if (b.type === 'code') return { ...base, kind: 'code', marks: [], link: false, plain: true }
    const runs = blockRuns(b), { start, end, collapsed } = at.sel
    const marks = collapsed ? typingMarks(el, runs, start) : null
    return {
      ...base, kind: kindName(b), plain: false, link: !!linkAt(runs, start, end),
      marks: (['b', 'i', 'u', 's', 'code'] as const).filter(key => (marks ? marks[key] : hasMark(runs, start, end, key))),
    }
  }
  const withPlace = (run: (b: EdBlock, el: HTMLElement, sel: Sel) => void) => {
    const at = place()
    const el = at && refs.current[at.b.id]
    if (!at || !el) return
    select(el, at.sel.start, at.sel.end)
    run(at.b, el, at.sel)
  }
  useReportedControls(readOnly ? undefined : controls, {
    view: viewNow,
    picked: () => {
      const node = getSelection()?.anchorNode
      const id = root.current?.contains(node ?? null) ? Object.keys(refs.current).find(key => refs.current[key]?.contains(node!)) : undefined
      const sel = id && selectionIn(refs.current[id])
      if (sel) caret.current = { id, sel }
    },
    mark: key => withPlace((b, el, sel) => { if (b.type !== 'code') toggleMark(b, el, sel, key) }),
    turn: (kind: TextKind) => withPlace(b => { if (b.type !== 'cell') convert(b, textKind(kind)) }),
    link: () => withPlace((b, el, sel) => {
      if (b.type === 'code') return
      const around = linkAt(blockRuns(b), sel.start, sel.end)
      const chosen = sel.collapsed && !around ? wordAround(b.text ?? '', sel.start) : sel
      if (chosen) openLinkField(b, el, chosen, around)
    }),
    table: () => withPlace(b => {
      const at = cellAt(b.id)?.table ?? b.id
      const rows = [['', '', ''], ['', '', ''], ['', '', '']]
      if (!cellAt(b.id) && !b.text) return pick(SLASH.find(item => item.id === 'table'), b)
      const table: EdBlock = { id: uid('b'), type: 'table', rows }
      commit(blocks.flatMap(x => (x.id === at ? [x, table] : [x])))
      focus(cellId(table.id, 0, 0), 'start')
    }),
    picture: () => {
      const at = place()
      choosePictures(at ? cellAt(at.b.id)?.table ?? at.b.id : blocks.at(-1)!.id)
    },
    undo: () => goBack('undo'),
    redo: () => goBack('redo'),
  }, blocks)

  const onInput = (b: EdBlock, el: HTMLElement, native: InputEvent) => {
    const composition = /Composition/.test(native?.inputType ?? '') ? compositions.current : null
    const write = (nb: EdBlock) => commit(withField(b.id, nb), false, blocks, composition)
    if (b.type === 'code') { setSlash(null); write({ ...b, text: codeText(el) }); return }
    dropPlaceholder(el)
    const sel = selectionIn(el)
    if (!tidy(el)) {
      el.innerHTML = toHtml(parseInline(el.innerHTML, { keepZwsp: true }))
      if (sel) select(el, sel.start, sel.end)
    }
    const runs = parseInline(el.innerHTML)
    let next = withRuns(b, runs)
    const caret = sel?.collapsed ? sel.start : null
    lastRule.current = null
    if (caret != null && native?.inputType === 'insertText' && /^[*_~`]$/.test(native.data || '')) {
      const hit = inlineRule(runs, caret)
      if (hit) {
        lastRule.current = { id: b.id, before: next, caret, after: hit.caret }
        next = withRuns(b, hit.runs)
        const marks = marksAt(hit.runs, hit.caret)
        delete marks[hit.key]
        focus(b.id, hit.caret, { pending: placeholderAt(hit.runs, hit.caret, marks) })
      }
    }
    if (b.type === 'p' && caret != null) {
      const rule = BLOCK_RULES.find(([re]) => re.test(textOf(sliceRuns(runs, 0, caret))))
      if (rule) {
        const rest = sliceRuns(runs, caret)
        lastRule.current = { id: b.id, before: next, caret, after: 0 }
        next = rule[1].type === 'code' ? retype({ ...b, text: textOf(rest) }, rule[1]) : withRuns(retype(b, rule[1]), rest)
        focus(b.id, 'start')
      }
    }
    if (next.type === 'p' && /^\/(?!\s)[^\n]{0,24}$/.test(next.text)) setSlash({ id: b.id, q: next.text.slice(1) })
    else setSlash(null)
    const rule = lastRule.current
    if (!rule) return write(next)
    const typed = withField(b.id, rule.before)
    history.note(blocks, typed, false, composition)
    commit(withField(b.id, next), true, typed)
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>, b: EdBlock, el: HTMLElement) => {
    if (slash && slash.id === b.id) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const n = slashItems.length || 1
        setSlash({ ...slash, i: (slashActive + (e.key === 'ArrowDown' ? 1 : n - 1)) % n })
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && slashItems.length) { e.preventDefault(); pick(slashItems[slashActive], b); return }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSlash(null); return }
    }
    if (historyKey(e)) return
    const rule = lastRule.current
    if (!rule?.table && !['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) lastRule.current = null
    const mod = e.metaKey || e.ctrlKey
    const code = b.type === 'code'
    const i = idx(b.id)
    const length = (b.text || '').length
    const sel = selectionIn(el) || { start: length, end: length, collapsed: true }

    if (mod && !e.altKey) {
      const key = e.key.toLowerCase()
      const byKey: Record<string, Exclude<MarkKey, 'href'>> = { b: 'b', i: 'i', u: 'u', e: 'code' }
      const mark = e.shiftKey ? (key === 'x' ? 's' : null) : byKey[key]
      if (mark) { e.preventDefault(); if (!code) toggleMark(b, el, sel, mark); return }
      if (key === 'k' && !e.shiftKey && !code) {
        const around = linkAt(blockRuns(b), sel.start, sel.end)
        if (sel.collapsed && !around) return
        e.preventDefault()
        openLinkField(b, el, sel, around)
        return
      }
    }
    if (b.type === 'cell') {
      if (e.key === 'Enter') { e.preventDefault(); if (!mod) document.execCommand('insertLineBreak') }
      if (e.altKey && !mod && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const { table, row, column } = cellAt(b.id)!
        e.preventDefault()
        documentTableActions(blocks.find(x => x.id === table) as EdBlock & Table, reshape).moveRow(row - 1, row + (e.key === 'ArrowUp' ? -2 : 0), column)
        return
      }
      const step = { ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowRight: [0, 1] }[e.key]
      if (!step || !sel.collapsed || mod || e.shiftKey || e.altKey || sel.start !== (step[0]! + step[1]! < 0 ? 0 : length)) return
      const at = cellAt(b.id)!
      const beside = refs.current[cellId(at.table, at.row + step[0]!, at.column + step[1]!)]
      if (beside) { e.preventDefault(); placeCaret(beside, step[0]! + step[1]! < 0 ? 'end' : 'start') }
      return
    }
    const to = blockShortcut(e)
    if (to) { e.preventDefault(); convert(b, to); return }
    if (mod && e.key === 'Enter' && b.type === 'check') { e.preventDefault(); replace(b.id, { ...b, done: !b.done }); return }

    if (e.key === 'Escape' && code) { e.preventDefault(); el.blur(); return }
    if (e.key === 'Tab' && code && !mod) {
      e.preventDefault()
      const at = codeSelection(el)
      if (at && (e.shiftKey || at.start !== at.end)) editCode(b, indentLines(b.text || '', at.start, at.end, e.shiftKey))
      else document.execCommand('insertText', false, '  ')
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (code) {
        const text = b.text || ''
        const exit = e.shiftKey || mod || (sel.collapsed && sel.start === text.length && text.endsWith('\n\n'))
        if (!exit) { document.execCommand('insertLineBreak'); return }
        const nb = newBlock()
        commit([...blocks.slice(0, i), { ...b, text: e.shiftKey || mod ? text : text.slice(0, -2) }, nb, ...blocks.slice(i + 1)])
        focus(nb.id, 'start')
        return
      }
      if (mod) return
      if (!b.text && ['li', 'ol', 'check', 'quote', 'callout'].includes(b.type)) { replace(b.id, retype(b, { type: 'p' })); focus(b.id, 'start'); return }
      const nextType = b.type === 'h' ? 'p' : b.type
      const fresh = newBlock(nextType, '', nextType === 'check' ? { done: false } : undefined)
      if (sel.collapsed && sel.start === 0 && b.text) {
        commit([...blocks.slice(0, i), b.type === 'h' ? newBlock() : b.start === undefined ? fresh : { ...fresh, start: b.start }, ...blocks.slice(i)])
        focus(b.id, 'start')
        return
      }
      const runs = blockRuns(b)
      const nb = withRuns(fresh, sliceRuns(runs, sel.end))
      commit([...blocks.slice(0, i), withRuns(b, sliceRuns(runs, 0, sel.start)), nb, ...blocks.slice(i + 1)])
      focus(nb.id, 'start')
      return
    }
    if (e.key === 'Backspace' && sel.collapsed && rule?.id === b.id && sel.start === rule.after) {
      e.preventDefault()
      replace(b.id, rule.before)
      focus(b.id, rule.caret)
      return
    }
    if (e.key === 'Backspace' && sel.collapsed && sel.start === 0) {
      if (b.type !== 'p') { e.preventDefault(); replace(b.id, retype(b, { type: 'p' })); focus(b.id, 'start'); return }
      if (i > 0) {
        const prev = blocks[i - 1]!
        e.preventDefault()
        if (writable(prev)) {
          const at = (prev.text || '').length
          const joined = prev.type === 'code' ? { ...prev, text: (prev.text as string) + (b.text as string) } : withRuns(prev, concatRuns(blockRuns(prev), blockRuns(b)))
          commit([...blocks.slice(0, i - 1), joined, ...blocks.slice(i + 1)])
          focus(prev.id, at || 'start')
        } else if (!b.text && prev.type !== 'code') remove(b.id)
      }
      return
    }
    if (e.key === 'ArrowUp' && sel.collapsed && sel.start === 0 && i > 0) {
      for (let j = i - 1; j >= 0; j--) if (writable(blocks[j]!)) { e.preventDefault(); placeCaret(refs.current[blocks[j]!.id], 'end'); break }
    } else if (e.key === 'ArrowDown' && sel.collapsed && sel.start === length && i < blocks.length - 1) {
      for (let j = i + 1; j < blocks.length; j++) if (writable(blocks[j]!)) { e.preventDefault(); placeCaret(refs.current[blocks[j]!.id], 'start'); break }
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLDivElement>, b: EdBlock) => {
    e.preventDefault()
    const el = refs.current[b.id]
    const plain = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
    if (b.type === 'code') {
      const at = codeSelection(el)
      if (at && plain) editCode(b, replaceText(b.text || '', at.start, at.end, plain))
      return
    }
    const files = [...e.clipboardData.files]
    if (takesPictures && files.length && !plain.trim() && !htmlToBlocks(e.clipboardData.getData('text/html')).length) {
      addPictures(files, cellAt(b.id)?.table ?? b.id)
      return
    }
    const length = (b.text || '').length
    const sel = selectionIn(el) || { start: length, end: length, collapsed: true }
    const runs = blockRuns(b)
    const url = plain.trim()
    if (!sel.collapsed && /^(https?:\/\/|mailto:)\S+$/i.test(url) && safeHref(url)) {
      replace(b.id, withRuns(b, setMark(runs, sel.start, sel.end, 'href', url)))
      focus(b.id, sel.end)
      return
    }
    const html = e.clipboardData.getData('text/html')
    const blocksIn = html ? htmlToBlocks(html) : []
    const goesIn = (p: PastedBlock) => p.type !== 'picture' || (b.type !== 'cell' && takesPictures && (!isLocal(p.file) || available('localFiles')))
    if (holdsOtherPictures(html) || !blocksIn.every(goesIn)) toast('Pictures were left out')
    if (b.type === 'cell') {
      const only = blocksIn.length === 1 ? blocksIn[0]! : null
      const grid = only?.type === 'table' ? cellsOf(only) : blocksIn.length ? null : tabbedCells(plain)
      if (grid && (grid.length > 1 || grid[0]!.length > 1)) {
        const at = cellAt(b.id)!
        const last = cellId(at.table, at.row + grid.length - 1, at.column + grid.at(-1)!.length - 1)
        const made = blocks.map(x => (x.id === at.table ? withBlock(x as EdBlock & Table, at.row, at.column, grid) : x))
        lastRule.current = { id: last, before: b, caret: sel.start, after: -1, table: blocks.find(x => x.id === at.table)!, made }
        commit(made)
        focus(last, 'end')
        return
      }
      const added = html ? pastedRuns(blocksIn) : inlineMarkdown(plain)
      if (!added.length) return
      replace(b.id, withRuns(b, concatRuns(sliceRuns(runs, 0, sel.start), added, sliceRuns(runs, sel.end))))
      focus(b.id, sel.start + textOf(added).length)
      return
    }
    let pasted = blocksIn
    if (!pasted.length) {
      if (!plain) return
      if (!plain.includes('\n') && !hasMarkdown(plain)) { document.execCommand('insertText', false, plain); return }
      pasted = markdownToBlocks(plain)
      if (!pasted.length) return
    }
    pasted = pasted.filter(goesIn)
    if (!pasted.length) return
    const left = sliceRuns(runs, 0, sel.start), right = sliceRuns(runs, sel.end)
    const made = pasted.map((p): EdBlock => {
      if (p.type === 'table' || p.type === 'picture') return { ...p, id: uid('b') }
      if (p.type === 'code') return newBlock('code', p.text)
      return withRuns(retype(newBlock('p'), p), p.runs)
    })
    const first = pasted[0]!
    const out: EdBlock[] = first.type === 'p' ? [withRuns(b, concatRuns(left, first.runs)), ...made.slice(1)]
      : b.type === 'p' && !textOf(left) ? made : [withRuns(b, left), ...made]
    let last = out[out.length - 1]!
    if (!TEXTUAL.includes(last.type) || last.type === 'code') { last = newBlock(); out.push(last) }
    const caretAt = last.text!.length
    out[out.length - 1] = withRuns(last, concatRuns(blockRuns(last), right))
    const i = idx(b.id)
    commit([...blocks.slice(0, i), ...out, ...blocks.slice(i + 1)])
    focus(last.id, caretAt)
  }

  const onBlur = (b: EdBlock, el: HTMLElement) => {
    setSlash(open => (open?.id === b.id ? null : open))
    if (b.type !== 'code' && el.textContent.includes(ZWSP)) el.innerHTML = blockHtml(b)
  }

  const applyLink = (href: string | null) => {
    const at = link!
    setLink(null)
    const b = fieldOf(at.id)
    if (!b || (b.text ?? '') !== at.text) return
    replace(b.id, withRuns(b, setMark(blockRuns(b), at.start, at.end, 'href', href ?? undefined)))
    focus(b.id, at.end)
  }

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest?.('.ws-b a[href]')
    if (!a || (!readOnly && !e.metaKey && !e.ctrlKey)) return
    e.preventDefault()
    openDocumentLink(a.getAttribute('href'), onOpenPage)
  }

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    const shown = [...root.current!.querySelectorAll<HTMLElement>('[data-block]')]
    const at = shown.findLast(el => el.getBoundingClientRect().top <= e.clientY)
    addPictures(e.dataTransfer.files, at?.dataset['block'] ?? null)
  }

  const slashTop = () => {
    const el = slash && refs.current[slash.id]
    return el ? el.offsetTop + el.offsetHeight + 8 : 0
  }

  let count = 0
  const numbers = blocks.map(b => (count = nextNumber(count, b)))
  const firstEmpty = blocks.length === 1 && blocks[0]!.type === 'p' && !blocks[0]!.text
  const latest = useRef<Handlers & PictureHandlers & { arrived: () => void; takeStep: typeof takeStep }>(null!)
  useLayoutEffect(() => {
    latest.current = { input: onInput, key: onKey, paste: onPaste, blur: onBlur, replace: b => replace(b.id, b), reshape, remove, openPage: onOpenPage,
      arrived, takeStep, again: pictures.again, leave: leavePicture, back: historyKey,
      words: (id, alt) => { const b = blocks.find(x => x.id === id); if (b) replace(id, { ...b, alt }) },
    }
  })
  const [on] = useState((): Handlers => ({
    input: (...args) => latest.current.input(...args),
    key: (...args) => latest.current.key(...args),
    paste: (...args) => history.paste(() => latest.current.paste(...args)),
    blur: (...args) => latest.current.blur(...args),
    replace: b => latest.current.replace(b),
    reshape: (...args) => latest.current.reshape(...args),
    remove: id => latest.current.remove(id),
    openPage: path => latest.current.openPage(path),
  }))
  const [onPicture] = useState((): PictureHandlers => ({
    words: (...args) => latest.current.words(...args),
    remove: id => latest.current.remove(id),
    leave: (...args) => latest.current.leave(...args),
    again: id => latest.current.again(id),
    back: e => { latest.current.back(e) },
  }))

  const render = (b: EdBlock, i: number) => {
    const marked = !!changed?.has(b.id)
    const row = marked ? '' : undefined
    const common = { b, reg, readOnly, on, changed: marked }
    switch (b.type) {
      case 'table':
        if (b.chartKind) return <ReportChart key={b.id} block={b as ChartBlock} locale={(language ?? documentLanguage({ body: blocks })) === 'vi' ? 'vi-VN' : 'en-US'} readOnly={readOnly} changed={marked ? CHANGED : undefined} onRows={rows => replace(b.id, { ...b, rows })} onRemove={() => remove(b.id)} />
        return <TableBlock key={b.id} b={b} reg={reg} on={on} readOnly={readOnly} changed={marked} />
      case 'picture': return <PictureFigure key={b.id} version={pictureVersion} picture={b as PictureBlock} upload={pictures.uploads[b.id]} on={onPicture} readOnly={readOnly} changed={marked} changedWords={CHANGED} />
      case 'issue': case 'doc': return <LinkBlock key={b.id} b={b} on={on} readOnly={readOnly} changed={marked} />
      case 'code': return <CodeBlock key={b.id} {...common} />
      case 'h': return <Editable key={b.id} {...common} outer label="Heading" ph="Heading"
        className={`wx-h wx-h${levelOf(b)} ed-head` + (levelOf(b) === 2 ? ' type-editor-heading' : '')} />
      case 'li': return <div key={b.id} className="ws-li-row li ed-list" data-changed={row}><Editable {...common} label="Text" className="type-reading li" /></div>
      case 'ol': return (
        <div key={b.id} className="ws-li-row ol ed-list" data-changed={row}>
          <span className="wx-num" aria-hidden="true">{numbers[i]}. </span><Editable {...common} label="Text" className="type-reading ol" />
        </div>
      )
      case 'check': return (
        <div key={b.id} className="ws-check ed-list" data-changed={row}>
          <Checkbox disabled={readOnly} checked={b.done} label="Done" onChange={() => replace(b.id, { ...b, done: !b.done })} />
          <Editable {...common} label="Text" ph="To do" className={'type-reading check' + (b.done ? ' wx-done' : '')} />
        </div>
      )
      case 'quote': return <div key={b.id} className="ed-quote ed-text" data-changed={row}><Editable {...common} label="Quote" className="type-reading wx-quote" /></div>
      case 'callout': return (
        <div key={b.id} className="ed-callout ed-node" data-changed={row}>
          <span className="ed-callout-icon" aria-hidden="true"><Icon name="edCallout" size={16} /></span>
          <Editable {...common} label="Callout" className="type-reading wx-callout" />
        </div>
      )
      default: return <Editable key={b.id} {...common} outer label="Text" ph={firstEmpty && i === 0 ? placeholder : ''} hint={LINE_HINT}
        list={slashOn === b.id ? slashId : undefined} option={slashOn === b.id ? `${slashId}-${slashItems[slashActive]!.id}` : undefined} className="type-reading p ed-text" />
    }
  }

  return (
    <div ref={root} className={'ws-editor' + (marksArrived && changed?.size ? ' ws-marks-new' : '')} onClick={onClick}
      onCompositionStart={e => { compositions.current += 1; composing.current = e.target }} onCompositionEnd={() => { composing.current = null }}
      onDragOver={readOnly || !takesPictures ? undefined : onDragOver} onDrop={readOnly || !takesPictures ? undefined : onDrop}>
      {blocks.map(render)}
      {onAskAbout && <AskSelection root={root} onAsk={picked => onAskAbout({ ...picked, blocks: blocks as Block[] })} />}
      {!readOnly && <OpenLink root={root} onOpenPage={onOpenPage} />}
      {!readOnly && <div className="ws-editor-tail" onMouseDown={e => { e.preventDefault(); const last = [...blocks].reverse().find(x => TEXTUAL.includes(x.type)); if (last && last === blocks[blocks.length - 1] && !last.text) placeCaret(refs.current[last.id], 'end'); else { const nb = newBlock(); commit([...blocks, nb]); focus(nb.id, 'start') } }} />}
      {slash && slashItems.length > 0 && (
        <div className="ws-slash" ref={slashBox} style={{ top: slashTop() }} onMouseDown={e => e.preventDefault()}>
          <div className="ws-slash-head">Insert</div>
          <div className="ws-slash-list" ref={slashList} id={slashId} role="listbox" aria-label="Insert">
            {slashItems.map((s, k) => (
              <div key={s.id} id={`${slashId}-${s.id}`} role="option" aria-selected={k === slashActive} className={'ws-slash-item' + (k === slashActive ? ' active' : '')}
                onMouseDown={() => { pick(s, blocks.find(x => x.id === slash.id)!) }} onMouseMove={e => { if (k !== slashActive && (e.movementX || e.movementY)) setSlash(sl => ({ ...sl, i: k }) as Slash) }}>
                <Icon name={s.icon} size={s.icon === 'vessel' ? 18 : s.icon.startsWith('ed') ? 14 : undefined} />{s.label}
              </div>
            ))}
          </div>
        </div>
      )}
      {picker && (
        <Menu anchor={refs.current[picker.id]} onClose={() => { setPicker(null); focus(picker.id, 'start') }} search placeholder={picker.kind === 'issue' ? 'Link an issue…' : 'Link a document…'} width={320}
          items={picker.kind === 'issue'
            ? issues.map(i => ({ id: i.id, label: i.id + '  ' + i.title, iconNode: <StatusIcon status={i.status} />, onSelect: () => { const b = blocks.find(x => x.id === picker.id)!; const after = newBlock(); commit(blocks.flatMap<EdBlock>(x => (x.id === b.id ? [{ id: b.id, type: 'issue', ref: i.id }, after] : [x]))); setPicker(null); focus(after.id, 'start') } }))
            : documents.filter(d => documentRole(d, session)).map(d => ({ id: d.id, label: d.title, icon: 'docRow', onSelect: () => { const b = blocks.find(x => x.id === picker.id)!; const after = newBlock(); commit(blocks.flatMap<EdBlock>(x => (x.id === b.id ? [{ id: b.id, type: 'doc', ref: d.id }, after] : [x]))); setPicker(null); focus(after.id, 'start') } }))} />
      )}
      {!readOnly && takesPictures && <input ref={fileInput} type="file" accept="image/*" multiple hidden aria-label="Pictures" onChange={e => { if (e.target.files?.length) addPictures(e.target.files, pictureAt.current); e.target.value = '' }} />}
      {link && <LinkField at={link} onApply={applyLink} onClose={() => { const at = link; setLink(null); focus(at.id, at.start, { end: at.end }) }} />}
    </div>
  )
}

export const blockLines = (bl: EdBlock) => {
  if (bl.type === 'table') return [bl.rows!.map(r => r.join(' | ')).join(' / ')]
  if (bl.type === 'picture') return [pictureWords(bl.alt)]
  if (bl.type === 'issue') return ['Linked ' + bl.ref]
  if (bl.type === 'doc') return ['Linked document ' + bl.ref]
  return bl.text ? [bl.text] : []
}

type Section = { title: string | undefined; lines: string[] }

export function toSections(blocks: EdBlock[]) {
  const out: Section[] = []
  let cur: Section | null = null
  for (const b of blocks) {
    if (b.type === 'h') { cur = { title: b.text, lines: [] }; out.push(cur) }
    else { if (!cur) { cur = { title: '', lines: [] }; out.push(cur) } cur.lines.push(...blockLines(b)) }
  }
  return out
}
