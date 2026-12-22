import { memo, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, FormEvent, KeyboardEvent, MouseEvent } from 'react'
import type { Block, BlockType } from '../../../../../shared/index.ts'
import { Checkbox, Icon, IconButton, Input, Menu, Popover, StatusIcon, Textarea, copyWithToast } from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { uid, useStore } from '../../../lib/store.ts'
import {
  ZWSP, blockHtml, blockRuns, concatRuns, hasMark, hasMarkdown, htmlToBlocks, inlineRule, linkAt, markdownToBlocks,
  marksAt, normalizeHref, parseInline, safeHref, setMark, sliceRuns, textOf, toHtml, withRuns, withText,
} from './richText.ts'
import { numericColumns } from './docxText.ts'
import type { MarkKey, Marks, Run } from './richText.ts'
import { openLink } from './links.ts'
import { useScrollCue } from './tableScroll.ts'
import { AskSelection } from './AskSelection.tsx'
import './editorIcons.ts'
import './Editor.css'

type EdBlock = { id: string; type: BlockType; text?: string; html?: string; level?: number; done?: boolean; rows?: string[][]; ref?: string; by?: string }
type Kind = { type: BlockType; level?: number; done?: boolean }
type Pos = 'start' | 'end' | number
type Sel = { start: number; end: number; collapsed: boolean }
type SlashItem = { id: string; label: string; icon: string; to?: Kind }
type Slash = { id: string; q: string; i?: number }
type LinkAt = { id: string; start: number; end: number; href: string; rect: DOMRect }
type Handlers = {
  input: (b: EdBlock, el: HTMLDivElement, native: InputEvent) => void
  key: (e: KeyboardEvent<HTMLDivElement>, b: EdBlock, el: HTMLDivElement) => void
  paste: (e: ClipboardEvent<HTMLDivElement>, b: EdBlock) => void
  blur: (b: EdBlock, el: HTMLDivElement) => void
  replace: (b: EdBlock) => void
  remove: (id: string) => void
  openPage: (path: string) => void
}
type Register = (id: string, el: HTMLDivElement | null) => void

export const newBlock = (type: BlockType = 'p', text = '', extra?: { done?: boolean }) => ({ id: uid('b'), type, text, ...extra }) as Block
const TEXTUAL: string[] = ['p', 'h', 'li', 'ol', 'check', 'quote', 'callout', 'code']
const levelOf = (b: EdBlock | Kind) => b.level || 2

const SLASH: SlashItem[] = [
  { id: 'h1', label: 'Heading 1', icon: 'edH1', to: { type: 'h', level: 1 } },
  { id: 'h2', label: 'Heading 2', icon: 'edH2', to: { type: 'h' } },
  { id: 'h3', label: 'Heading 3', icon: 'edH3', to: { type: 'h', level: 3 } },
  { id: 'li', label: 'Bulleted list', icon: 'edBullets', to: { type: 'li' } },
  { id: 'ol', label: 'Numbered list', icon: 'edNumbers', to: { type: 'ol' } },
  { id: 'checklist', label: 'Checklist', icon: 'checkSel', to: { type: 'check' } },
  { id: 'quote', label: 'Quote', icon: 'quote', to: { type: 'quote' } },
  { id: 'code', label: 'Code block', icon: 'edCode', to: { type: 'code' } },
  { id: 'callout', label: 'Callout', icon: 'edCallout', to: { type: 'callout' } },
  { id: 'table', label: 'Table', icon: 'iTable' },
  { id: 'issue', label: 'Link an issue', icon: 'issue' },
  { id: 'doc', label: 'Link a document', icon: 'docRow' },
  { id: 'legan', label: 'Ask Legan to draft', icon: 'vessel' },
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
  const { level: _level, done: _done, ...rest } = b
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
function offsetIn(el: HTMLElement, node: Node, offset: number) {
  const range = document.createRange()
  range.selectNodeContents(el)
  range.setEnd(node, offset)
  return visible(range.toString())
}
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

type EditableProps = { b: EdBlock; className: string; ph?: string; hint?: string; label: string; reg: Register; readOnly?: boolean | undefined; on: Handlers; plain?: boolean; changed?: boolean; outer?: boolean }

const Editable = memo(function Editable({ b, className, ph, hint, label, reg, readOnly, on, plain, changed, outer }: EditableProps) {
  const ref = useRef<HTMLDivElement>(null)
  const html = plain ? null : blockHtml(b)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (plain) { if (el.textContent !== codeDom(b.text || '')) el.textContent = codeDom(b.text || ''); return }
    if (toHtml(parseInline(el.innerHTML)) !== html) el.innerHTML = html ?? ''
  }, [html, plain, b.text])
  return (
    <div ref={el => { ref.current = el; reg(b.id, el) }} className={'ws-b ' + className} data-ph={ph} data-hint={readOnly ? undefined : hint} data-block={b.id}
      data-changed={changed && outer ? '' : undefined} aria-description={changed ? CHANGED : undefined}
      contentEditable={readOnly ? 'false' : plain ? 'plaintext-only' : 'true'} suppressContentEditableWarning role="textbox"
      aria-multiline={plain ? 'true' : 'false'} aria-label={label} aria-readonly={readOnly || undefined} spellCheck={plain ? false : undefined}
      onInput={readOnly ? undefined : e => on.input(b, e.currentTarget, e.nativeEvent as InputEvent)}
      onKeyDown={readOnly ? undefined : e => on.key(e, b, e.currentTarget)}
      onPaste={readOnly ? undefined : e => on.paste(e, b)}
      onBlur={readOnly ? undefined : e => on.blur(b, e.currentTarget)} />
  )
})

type CodeBlockProps = { b: EdBlock; reg: Register; readOnly?: boolean | undefined; on: Handlers; changed: boolean }

const CodeBlock = memo(function CodeBlock({ b, reg, readOnly, on, changed }: CodeBlockProps) {
  const lines = (b.text || '').split('\n').length
  return (
    <div className="ed-code ed-node" data-changed={changed ? '' : undefined}>
      <div className="ed-code-bar">
        <span className="ed-code-lang">Plaintext</span>
        <IconButton icon="copy" label="Copy code" size="sm" onClick={() => copyWithToast(b.text || '', 'Code copied')} />
        {!readOnly && <><i className="ed-code-sep" /><IconButton icon="trash" label="Remove code block" size="sm" onClick={() => on.remove(b.id)} /></>}
      </div>
      <div className="ed-code-body">
        <div className="ed-code-gutter" aria-hidden="true">{Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}</div>
        <Editable b={b} plain className="wx-code" label="Code" reg={reg} readOnly={readOnly} on={on} changed={changed} />
      </div>
    </div>
  )
})

type TableBlockProps = { b: EdBlock; on: Handlers; readOnly?: boolean | undefined; changed: boolean }

const TableBlock = memo(function TableBlock({ b, on, readOnly, changed }: TableBlockProps) {
  const set = (r: number, c: number, v: string) => on.replace({ ...b, rows: b.rows!.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) })
  const [cue, more] = useScrollCue()
  const numeric = numericColumns(b.rows!)
  return (
    <div data-block={b.id} className="ed-table-wrap ed-node" data-changed={changed ? '' : undefined} aria-description={changed ? CHANGED : undefined}>
      <div className={'ed-table-scroll' + (more ? ' scrolls' : '')} ref={cue}>
        <table className="ed-table">
          <tbody>
            {b.rows!.map((row, r) => (
              <tr key={r}>{row.map((cell, c) => (
                <td key={c} className={r === 0 ? 'wx-head' : undefined} data-number={numeric[c] ? '' : undefined}>
                  <Textarea bare autoSize rows={1} value={cell} readOnly={readOnly} aria-label={`Row ${r + 1}, column ${c + 1}`}
                    placeholder={r === 0 && !readOnly ? 'Column' : ''} onChange={e => set(r, c, e.target.value)} />
                </td>
              ))}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="ed-table-tools">
          <button onClick={() => on.replace({ ...b, rows: [...b.rows!, b.rows![0]!.map(() => '')] })}>Add row</button>
          <button onClick={() => on.replace({ ...b, rows: b.rows!.map(r => [...r, '']) })}>Add column</button>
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
  const documents = useStore(s => s.documents)
  if (b.type === 'issue') {
    const i = issues.find(x => x.id === b.ref)
    return (
      <div data-block={b.id} className="ws-linkblock ed-node" {...mark}>
        <a href={hrefTo('/issue/' + b.ref)} onClick={openLink('/issue/' + b.ref, on.openPage)}><Icon name="issue" />{i && <StatusIcon status={i.status} />}<span className="wx-id">{b.ref}</span><span>{i?.title || 'Issue'}</span></a>
        {!readOnly && <button aria-label="Remove link" onClick={() => on.remove(b.id)}><Icon name="close" /></button>}
      </div>
    )
  }
  const d = documents.find(x => x.id === b.ref)
  return (
    <div data-block={b.id} className="ws-linkblock ed-node" {...mark}>
      <a href={hrefTo('/document/' + b.ref)} onClick={openLink('/document/' + b.ref, on.openPage)}><Icon name="docRow" /><span>{d?.title || 'Document'}</span></a>
      {!readOnly && <button aria-label="Remove link" onClick={() => on.remove(b.id)}><Icon name="close" /></button>}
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
  initial: Block[]
  incoming?: Block[] | undefined
  onChange?: ((blocks: Block[]) => void) | undefined
  onAskLegan?: (() => void) | undefined
  onAskAbout?: ((picked: { blockId: string | null; text: string; blocks: Block[] }) => void) | undefined
  onOpenPage?: ((path: string) => void) | undefined
  readOnly?: boolean | undefined
  placeholder?: string | undefined
  changed?: ReadonlySet<string> | undefined
  marksArrived?: boolean | undefined
}

export function Editor({ initial, incoming, onChange, onAskLegan, onAskAbout, onOpenPage = navigate, readOnly, placeholder = 'Type / for commands', changed, marksArrived = false }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [blocks, setBlocks] = useState<EdBlock[]>(initial.length ? initial : [newBlock()])
  const [slash, setSlash] = useState<Slash | null>(null)
  const [picker, setPicker] = useState<{ id: string; kind: string } | null>(null)
  const [link, setLink] = useState<LinkAt | null>(null)
  const refs = useRef<Record<string, HTMLElement | null>>({})
  const focusReq = useRef<{ id: string; pos: Pos; end?: number; pending?: string } | null>(null)
  const lastRule = useRef<{ id: string; before: EdBlock; caret: number; after: number } | null>(null)
  const slashList = useRef<HTMLDivElement>(null)
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)

  const commit = (next: EdBlock[]) => { setBlocks(next); onChange?.(next as Block[]) }
  const [reg] = useState(() => (id: string, el: HTMLElement | null) => { refs.current[id] = el })
  const focus = (id: string, pos: Pos, extra?: { end?: number; pending?: string }) => { focusReq.current = { id, pos, ...extra } }
  useLayoutEffect(() => {
    const f = focusReq.current
    if (!f) return
    focusReq.current = null
    const el = refs.current[f.id]
    if (!el) return
    if (f.pending != null) { el.innerHTML = f.pending; caretAfterPlaceholder(el) }
    else if (f.end != null) select(el, f.pos as number, f.end)
    else placeCaret(el, f.pos)
  })

  const adopted = useRef(incoming)
  useLayoutEffect(() => {
    if (!incoming || incoming === adopted.current) return
    adopted.current = incoming
    const next = incoming.length ? incoming : [newBlock()]
    const kept = new Set(next.map(b => b.id))
    const active = Object.keys(refs.current).find(id => refs.current[id] && refs.current[id] === document.activeElement)
    const sel = active && kept.has(active) ? selectionIn(refs.current[active]) : null
    lastRule.current = null
    setBlocks(next)
    setSlash(open => (open && kept.has(open.id) ? open : null))
    setPicker(open => (open && kept.has(open.id) ? open : null))
    setLink(open => (open && kept.has(open.id) ? open : null))
    if (sel && active) focus(active, sel.start, { end: sel.end })
  }, [incoming])

  const idx = (id: string) => blocks.findIndex(b => b.id === id)
  const replace = (id: string, nb: EdBlock) => commit(blocks.map(b => (b.id === id ? nb : b)))
  const remove = (id: string) => { const next = blocks.filter(b => b.id !== id); commit(next.length ? next : [newBlock()]) }

  const slashItems = slash ? SLASH.filter(s => s.label.toLowerCase().includes(slash.q.toLowerCase())) : []
  const slashActive = slash ? Math.min(slash.i ?? (slash.q ? 0 : SLASH.length - 1), Math.max(0, slashItems.length - 1)) : 0
  useLayoutEffect(() => {
    const list = slashList.current, item = list?.querySelector<HTMLElement>('.active')
    if (!item || !list) return
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop - 4
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight + 4
  }, [slash, slashActive])

  const pick = (item: SlashItem | undefined, b: EdBlock) => {
    setSlash(null)
    if (!item) return
    if (item.to) { replace(b.id, retype(withText(b, ''), item.to)); focus(b.id, 'start') }
    else if (item.id === 'table') {
      const t: EdBlock = { id: b.id, type: 'table', rows: [['', '', ''], ['', '', ''], ['', '', '']] }
      const after = newBlock()
      commit(blocks.flatMap<EdBlock>(x => (x.id === b.id ? [t, after] : [x])))
      focus(after.id, 'start')
    } else if (item.id === 'legan') { replace(b.id, withText(b, '')); focus(b.id, 'start'); onAskLegan?.() }
    else { replace(b.id, withText(b, '')); setPicker({ id: b.id, kind: item.id }) }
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

  const onInput = (b: EdBlock, el: HTMLElement, native: InputEvent) => {
    if (b.type === 'code') { setSlash(null); replace(b.id, { ...b, text: codeText(el) }); return }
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
    commit(blocks.map(x => (x.id === b.id ? next : x)))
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
    const rule = lastRule.current
    if (!['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) lastRule.current = null
    const mod = e.metaKey || e.ctrlKey
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z' && rule?.id === b.id) {
      e.preventDefault()
      replace(b.id, rule.before)
      focus(b.id, rule.caret)
      return
    }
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
        const [start, end] = sel.collapsed ? around! : [sel.start, sel.end]
        setLink({ id: b.id, start, end, href: around?.[2] || '', rect: rangeOf(el, start, end).getBoundingClientRect() })
        return
      }
    }
    const to = blockShortcut(e)
    if (to) { e.preventDefault(); convert(b, to); return }
    if (mod && e.key === 'Enter' && b.type === 'check') { e.preventDefault(); replace(b.id, { ...b, done: !b.done }); return }

    if (e.key === 'Tab' && code && !mod) { e.preventDefault(); document.execCommand('insertText', false, '  '); return }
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
        commit([...blocks.slice(0, i), b.type === 'h' ? newBlock() : fresh, ...blocks.slice(i)])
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
        if (TEXTUAL.includes(prev.type)) {
          const at = (prev.text || '').length
          const joined = prev.type === 'code' ? { ...prev, text: (prev.text as string) + (b.text as string) } : withRuns(prev, concatRuns(blockRuns(prev), blockRuns(b)))
          commit([...blocks.slice(0, i - 1), joined, ...blocks.slice(i + 1)])
          focus(prev.id, at || 'start')
        } else if (!b.text) remove(b.id)
      }
      return
    }
    if (e.key === 'ArrowUp' && sel.collapsed && sel.start === 0 && i > 0) {
      for (let j = i - 1; j >= 0; j--) if (TEXTUAL.includes(blocks[j]!.type)) { e.preventDefault(); placeCaret(refs.current[blocks[j]!.id], 'end'); break }
    } else if (e.key === 'ArrowDown' && sel.collapsed && sel.start === length && i < blocks.length - 1) {
      for (let j = i + 1; j < blocks.length; j++) if (TEXTUAL.includes(blocks[j]!.type)) { e.preventDefault(); placeCaret(refs.current[blocks[j]!.id], 'start'); break }
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLDivElement>, b: EdBlock) => {
    e.preventDefault()
    const el = refs.current[b.id]
    const plain = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
    if (b.type === 'code') {
      plain.split('\n').forEach((line, i) => { if (i) document.execCommand('insertLineBreak'); if (line) document.execCommand('insertText', false, line) })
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
    let pasted = html ? htmlToBlocks(html) : []
    if (!pasted.length) {
      if (!plain) return
      if (!plain.includes('\n') && !hasMarkdown(plain)) { document.execCommand('insertText', false, plain); return }
      pasted = markdownToBlocks(plain)
      if (!pasted.length) return
    }
    const left = sliceRuns(runs, 0, sel.start), right = sliceRuns(runs, sel.end)
    const made = pasted.map((p): EdBlock => {
      if (p.type === 'table') return { id: uid('b'), type: 'table', rows: p.rows }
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
    if (b.type !== 'code' && el.textContent.includes(ZWSP)) el.innerHTML = blockHtml(b)
  }

  const applyLink = (href: string | null) => {
    const at = link!
    setLink(null)
    const b = blocks.find(x => x.id === at.id)
    if (!b) return
    replace(b.id, withRuns(b, setMark(blockRuns(b), at.start, at.end, 'href', href ?? undefined)))
    focus(b.id, at.end)
  }

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest?.('.ws-b a[href]')
    if (!a || (!readOnly && !e.metaKey && !e.ctrlKey)) return
    e.preventDefault()
    const href = safeHref(a.getAttribute('href'))
    if (!href) return
    if (href.startsWith('#/')) onOpenPage(href.slice(1))
    else if (href.startsWith('#')) location.hash = href
    else window.open(href, '_blank', 'noopener,noreferrer')
  }

  const slashTop = () => {
    const el = slash && refs.current[slash.id]
    return el ? el.offsetTop + el.offsetHeight + 8 : 0
  }

  let count = 0
  const numbers = blocks.map(b => (b.type === 'ol' ? ++count : (count = 0)))
  const firstEmpty = blocks.length === 1 && blocks[0]!.type === 'p' && !blocks[0]!.text
  const latest = useRef<Handlers>(null!)
  useLayoutEffect(() => {
    latest.current = { input: onInput, key: onKey, paste: onPaste, blur: onBlur, replace: b => replace(b.id, b), remove, openPage: onOpenPage }
  })
  const [on] = useState((): Handlers => ({
    input: (...args) => latest.current.input(...args),
    key: (...args) => latest.current.key(...args),
    paste: (...args) => latest.current.paste(...args),
    blur: (...args) => latest.current.blur(...args),
    replace: b => latest.current.replace(b),
    remove: id => latest.current.remove(id),
    openPage: path => latest.current.openPage(path),
  }))

  const render = (b: EdBlock, i: number) => {
    const marked = !!changed?.has(b.id)
    const row = marked ? '' : undefined
    const common = { b, reg, readOnly, on, changed: marked }
    switch (b.type) {
      case 'table': return <TableBlock key={b.id} b={b} on={on} readOnly={readOnly} changed={marked} />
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
      default: return <Editable key={b.id} {...common} outer label="Text" ph={firstEmpty && i === 0 ? placeholder : ''} hint={LINE_HINT} className="type-reading p ed-text" />
    }
  }

  return (
    <div ref={root} className={'ws-editor' + (marksArrived && changed?.size ? ' ws-marks-new' : '')} onClick={onClick}>
      {blocks.map(render)}
      {onAskAbout && <AskSelection root={root} onAsk={picked => onAskAbout({ ...picked, blocks: blocks as Block[] })} />}
      {!readOnly && <div className="ws-editor-tail" onMouseDown={e => { e.preventDefault(); const last = [...blocks].reverse().find(x => TEXTUAL.includes(x.type)); if (last && last === blocks[blocks.length - 1] && !last.text) placeCaret(refs.current[last.id], 'end'); else { const nb = newBlock(); commit([...blocks, nb]); focus(nb.id, 'start') } }} />}
      {slash && slashItems.length > 0 && (
        <div className="ws-slash" style={{ top: slashTop() }} role="listbox" aria-label="Insert">
          <div className="ws-slash-head">Insert</div>
          <div className="ws-slash-list" ref={slashList}>
            {slashItems.map((s, k) => (
              <div key={s.id} role="option" aria-selected={k === slashActive} className={'ws-slash-item' + (k === slashActive ? ' active' : '')}
                onMouseDown={e => { e.preventDefault(); pick(s, blocks.find(x => x.id === slash.id)!) }} onMouseEnter={() => setSlash(sl => ({ ...sl, i: k }) as Slash)}>
                <Icon name={s.icon} size={s.icon === 'vessel' ? 18 : s.icon.startsWith('ed') ? 14 : undefined} />{s.label}
              </div>
            ))}
          </div>
          <div className="ws-slash-foot">Review the draft before sharing.</div>
        </div>
      )}
      {picker && (
        <Menu anchor={refs.current[picker.id]} onClose={() => { setPicker(null); focus(picker.id, 'start') }} search placeholder={picker.kind === 'issue' ? 'Link an issue…' : 'Link a document…'} width={320}
          items={picker.kind === 'issue'
            ? issues.map(i => ({ id: i.id, label: i.id + '  ' + i.title, iconNode: <StatusIcon status={i.status} />, onSelect: () => { const b = blocks.find(x => x.id === picker.id)!; const after = newBlock(); commit(blocks.flatMap<EdBlock>(x => (x.id === b.id ? [{ id: b.id, type: 'issue', ref: i.id }, after] : [x]))); setPicker(null); focus(after.id, 'start') } }))
            : documents.map(d => ({ id: d.id, label: d.title, icon: 'docRow', onSelect: () => { const b = blocks.find(x => x.id === picker.id)!; const after = newBlock(); commit(blocks.flatMap<EdBlock>(x => (x.id === b.id ? [{ id: b.id, type: 'doc', ref: d.id }, after] : [x]))); setPicker(null); focus(after.id, 'start') } }))} />
      )}
      {link && <LinkField at={link} onApply={applyLink} onClose={() => { const at = link; setLink(null); focus(at.id, at.start, { end: at.end }) }} />}
    </div>
  )
}

export const blockLines = (bl: EdBlock) => {
  if (bl.type === 'table') return [bl.rows!.map(r => r.join(' | ')).join(' / ')]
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
