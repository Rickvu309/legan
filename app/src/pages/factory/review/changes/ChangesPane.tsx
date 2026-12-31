import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Button, EmptyState, Icon, useHotkey } from '../../../../design-system/index.ts'
import { LINE_LIMIT, type ChangeEntry } from './entries.ts'
import { HUNK_HEAD, CODE_PAD, lastAtOrBefore, layoutChanges, ROW, type EntryLayout } from './layout.ts'
import { safeEnd, squeezed, visibleText, type LineKind, type PatchHunk, type PatchLine } from './parse.ts'
import { ChangeCounts, FilePath, RenamedFrom, shortPath, VisibleText, WholeLineDialog, type WholeLine } from './parts.tsx'
import { Unnamed } from '../Unnamed.tsx'
import { LoadingLines, PaneHead, PatchNotice } from './PaneHead.tsx'
import { useChanges, type ChangesInput } from './useChanges.ts'
import './changes.css'

const ALL_ROWS = 400
const ALL_FILES = 40
const OVERSCAN = 600
const STEP = 200
const GAP_ABOVE = 8
const SIGN: Record<LineKind, string> = { add: '+', remove: '−', context: '' }
const KIND_WORD: Record<LineKind, string> = { add: 'Added', remove: 'Removed', context: '' }
const CHANGE_WORD: Record<ChangeEntry['change'], string> = { added: 'Added', modified: 'Modified', deleted: 'Deleted', renamed: 'Renamed' }

type ShowLine = (line: WholeLine) => void

type View = { top: number; bottom: number }

function scrollParent(element: HTMLElement): Element {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return document.scrollingElement!
}

function viewIn(scroller: Element, root: HTMLElement): View {
  const page = scroller === document.scrollingElement
  const top = (page ? 0 : scroller.getBoundingClientRect().top + scroller.clientTop) - root.getBoundingClientRect().top
  return { top, bottom: top + (page ? innerHeight : scroller.clientHeight) }
}

function CodeText({ text, title, onWhole, children }: { text: string; title: string; onWhole: ShowLine; children?: ReactNode }) {
  const { parts, more } = squeezed(text, LINE_LIMIT)
  const gaps = parts.some(part => typeof part === 'number')
  return (
    <span role="cell" className="diffv-text">
      {parts.map((part, i) => typeof part === 'number'
        ? <span key={i} className="fac-cg-hidden-char">{part.toLocaleString('en-US')} spaces</span>
        : <VisibleText key={i} text={part} />)}
      {more && '…'}
      {!text && '\u200b'}
      {children}
      {(more || gaps) && (
        <Button size="sm" className="fac-cg-whole-open" aria-label={`Show whole line, ${text.length.toLocaleString('en-US')} characters`} onClick={() => onWhole({ title, text })}>
          Show whole line
        </Button>
      )}
    </span>
  )
}

type LineProps = { line: PatchLine; index: number; path: string; mixedEndings: boolean; onWhole: ShowLine }

const Line = memo(function Line({ line, index, path, mixedEndings, onWhole }: LineProps) {
  const { kind, text, ending } = line
  return (
    <div role="row" aria-rowindex={index} className={`diffv-line is-${kind}`}>
      <span role="cell" className="diffv-num">{line.old}</span>
      <span role="cell" className="diffv-num">{line.new}</span>
      <span role="cell" className="diffv-sign"><span aria-hidden="true">{SIGN[kind]}</span><span className="sr-only">{KIND_WORD[kind]}</span></span>
      <CodeText text={text} title={`Line ${line.new ?? line.old} of ${shortPath(path)}`} onWhole={onWhole}>
        {mixedEndings && ending === 'crlf' && <span className="fac-cg-hidden-char">\r</span>}
        {ending === 'none' && <span className="fac-cg-line-note">No newline at end of file</span>}
      </CodeText>
    </div>
  )
})

type HunkProps = { hunk: PatchHunk; top: number; from: number; to: number; row: number; entry: ChangeEntry; onWhole: ShowLine }

function Hunk({ hunk, top, from, to, row, entry, onWhole }: HunkProps) {
  const start = Math.max(0, Math.floor((from - top - HUNK_HEAD) / ROW))
  const end = Math.min(hunk.lines.length, Math.ceil((to - top - HUNK_HEAD) / ROW))
  return (
    <>
      {from < top + HUNK_HEAD && (
        <div role="rowgroup" className="fac-cg-rows" style={{ top }}>
          <div role="row" aria-rowindex={row} className="diffv-hunk-head"><span role="cell"><VisibleText text={hunk.header.slice(0, safeEnd(hunk.header, LINE_LIMIT))} /></span></div>
        </div>
      )}
      {end > start && (
        <div role="rowgroup" className="fac-cg-rows" style={{ top: top + HUNK_HEAD + start * ROW }}>
          {hunk.lines.slice(start, end).map((line, i) => (
            <Line key={start + i} line={line} index={row + 1 + start + i} path={entry.path} mixedEndings={entry.mixedEndings} onWhole={onWhole} />
          ))}
        </div>
      )}
    </>
  )
}

function Code({ entry, layout, from, to, onWhole }: { entry: ChangeEntry; layout: EntryLayout; from: number; to: number; onWhole: ShowLine }) {
  const firstRows = useMemo(() => {
    let row = layout.paths.length + 1
    return entry.hunks.map(hunk => {
      const first = row
      row += hunk.lines.length + 1
      return first
    })
  }, [entry, layout.paths.length])
  const first = Math.max(0, lastAtOrBefore(layout.hunkTops, from))
  const last = lastAtOrBefore(layout.hunkTops, to)
  const columns = Math.max(entry.columns, ...layout.paths.map(path => Math.min(path.length, LINE_LIMIT)))
  return (
    <div className="fac-cg-code" role="table" tabIndex={0} aria-label={`Changes in ${visibleText(shortPath(entry.path))}`} aria-rowcount={layout.paths.length + entry.hunks.length + entry.lines} style={{ height: layout.code }}>
      <div className="fac-cg-sheet" role="presentation" style={{ minWidth: `calc(${columns}ch + 104px)` }}>
        {!!layout.paths.length && from < CODE_PAD + layout.paths.length * ROW && (
          <div role="rowgroup" className="fac-cg-rows fac-cg-path-rows" style={{ top: CODE_PAD }}>
            {layout.paths.map((path, i) => <div key={i} role="row" aria-rowindex={i + 1} className="diffv-line"><CodeText text={path} title="Whole path" onWhole={onWhole} /></div>)}
          </div>
        )}
        {entry.hunks.slice(first, last + 1).map((hunk, i) => (
          <Hunk key={first + i} hunk={hunk} top={layout.hunkTops[first + i]!} from={from} to={to} row={firstRows[first + i]!} entry={entry} onWhole={onWhole} />
        ))}
      </div>
    </div>
  )
}

type FileProps = { id: string; entry: ChangeEntry; layout: EntryLayout; top: number; unnamed: boolean; renewed: boolean; from: number; to: number; onToggle: (key: string) => void; onWhole: ShowLine }

const File = memo(function File({ id, entry, layout, top, unnamed, renewed, from, to, onToggle, onWhole }: FileProps) {
  const { open, head, note } = layout
  const folds = entry.shown !== 'waiting'
  const codeTop = head + entry.notes.length * note
  const inner = (
    <>
      {folds && <Icon name="chevronDown" className={'diffv-chev chev' + (open ? '' : ' shut')} />}
      <span className="fac-cg-file-path">
        {entry.from && <RenamedFrom path={entry.from} />}
        <FilePath path={entry.path} />
      </span>
      <span className="fac-cg-file-meta">
        {unnamed && <span className="fac-cg-file-hint is-unnamed">Not explained</span>}
        {renewed && <span className="fac-cg-file-hint is-renewed">New changes</span>}
        <span className={`diffv-status is-${entry.change}`}>{CHANGE_WORD[entry.change]}</span>
        {!open && (entry.shown === 'none' || entry.shown === 'part') && <span className="fac-cg-file-hint">{entry.shown === 'none' ? 'Not shown here' : entry.mayGoOn ? 'May go on' : 'Shown in part'}</span>}
        <ChangeCounts added={entry.added} removed={entry.removed} />
      </span>
    </>
  )
  return (
    <div className={'diffv fac-cg-file' + (open ? ' open' : '')} style={{ top, height: layout.height, '--fac-cg-head': head + 'px', '--fac-cg-note': note + 'px' } as CSSProperties} data-key={entry.key}>
      <h3 className="fac-cg-file-title">
        {folds
          ? <Button kind="ghost" id={id} className="diffv-head fac-cg-file-head" aria-expanded={open} onClick={() => onToggle(entry.key)}>{inner}</Button>
          : <div id={id} tabIndex={-1} className="diffv-head fac-cg-file-head">{inner}</div>}
      </h3>
      {open && entry.notes.map(text => <p key={text} className="fac-cg-note"><Icon name="info" /><span>{text}</span></p>)}
      {open && layout.code > 0 && <Code entry={entry} layout={layout} from={from - codeTop} to={to - codeTop} onWhole={onWhole} />}
      {open && entry.cut && !!entry.hunks.length && <p className="fac-cg-note is-cut"><Icon name="alert" /><span>The diff was cut short here. The rest of this file isn’t shown.</span></p>}
    </div>
  )
})

export type { PatchSource } from './useChanges.ts'

export type Seek = { path: string }

const NONE: ReadonlySet<string> = new Set()

export type ChangesPaneProps = ChangesInput & { machine: string; branch: string; unnamed?: ReadonlySet<string>; renewed?: ReadonlySet<string>; seek?: Seek | null; onShown?: (whole: boolean | null) => void }

export function ChangesPane({ machine, branch, unnamed = NONE, renewed = NONE, seek = null, onShown, ...input }: ChangesPaneProps) {
  const state = useChanges(input)
  const shownWhole = state.patch === 'loading' ? null : state.whole
  useEffect(() => onShown?.(shownWhole), [onShown, shownWhole])
  const { entries, active, request, isOpen, toggle, go, setActive } = state
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const scroller = useRef<Element | null>(null)
  const jumpedTo = useRef<number | null>(null)
  const handled = useRef(request)
  const [width, setWidth] = useState(0)
  const [stickyTop, setStickyTop] = useState(0)
  const [view, setView] = useState<View>({ top: 0, bottom: 1200 })
  const [focused, setFocused] = useState<string | null>(null)
  const [whole, setWhole] = useState<WholeLine | null>(null)
  const sought = useRef<Seek | null>(null)
  useEffect(() => {
    if (!seek || sought.current === seek) return
    sought.current = seek
    const entry = entries.find(({ path, from }) => path === seek.path || from === seek.path)
    if (entry) go(entry.key, { open: true })
  }, [seek, entries, go])
  const listed = entries.length > 0 && state.patch !== 'loading'
  const layout = useMemo(() => layoutChanges(entries, isOpen, width), [entries, isOpen, width])

  const update = useCallback(() => {
    const element = root.current
    if (!element) return null
    const at = scroller.current?.contains(element) ? scroller.current : (scroller.current = scrollParent(element))
    const seen = viewIn(at, element)
    const top = Math.floor((seen.top - OVERSCAN) / STEP) * STEP
    const bottom = Math.ceil((seen.bottom + OVERSCAN) / STEP) * STEP
    setView(known => known.top === top && known.bottom === bottom ? known : { top, bottom })
    return { at, seen }
  }, [])

  useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const measure = () => {
      if (!element.clientWidth) return
      setWidth(element.clientWidth)
      setStickyTop(bar.current?.offsetHeight ?? 0)
      update()
    }
    const resize = new ResizeObserver(measure)
    measure()
    resize.observe(element)
    if (bar.current) resize.observe(bar.current)
    const at = update()?.at
    if (at) resize.observe(at)
    return () => resize.disconnect()
  }, [update, listed])

  useEffect(() => {
    const scroll = () => {
      if (!root.current?.clientWidth) return
      const now = update()
      if (!now || (jumpedTo.current != null && Math.abs(now.at.scrollTop - jumpedTo.current) < 2)) return
      jumpedTo.current = null
      const at = lastAtOrBefore(layout.tops, now.seen.top + stickyTop + GAP_ABOVE)
      const entry = entries[at]
      if (entry) setActive(entry.key)
    }
    const at = scroller.current
    const target = at === document.scrollingElement ? window : at
    target?.addEventListener('scroll', scroll, { passive: true })
    return () => target?.removeEventListener('scroll', scroll)
  }, [update, layout, entries, setActive, stickyTop, width])

  useLayoutEffect(() => {
    if (!request || handled.current === request || !width || !root.current?.clientWidth) return
    handled.current = request
    const index = entries.findIndex(entry => entry.key === request.key)
    const now = update()
    if (index < 0 || !now) return
    const offset = layout.tops[index]! - now.seen.top - stickyTop
    if (request.align === 'start' || offset < 0) {
      now.at.scrollTop += offset
      jumpedTo.current = now.at.scrollTop
      update()
    }
    if (request.focus) document.getElementById(`${id}-${index}`)?.focus({ preventScroll: true })
  }, [request, entries, layout, id, stickyTop, update, width])

  const step = (by: number) => {
    const at = entries.findIndex(entry => entry.key === active)
    const next = entries[Math.min(entries.length - 1, Math.max(0, at + by))]
    if (next && root.current?.clientWidth) go(next.key)
  }
  useHotkey(']', () => step(1), { enabled: listed })
  useHotkey('[', () => step(-1), { enabled: listed })
  const headKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key.toLowerCase() !== 'o' || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    const key = event.target instanceof Element && event.target.closest('.fac-cg-file-head[aria-expanded]')?.closest<HTMLElement>('[data-key]')?.dataset['key']
    if (!key) return
    event.preventDefault()
    toggle(key)
  }

  if (!entries.length) {
    return (
      <div className="fac-cg">
        <PatchNotice state={state} machine={machine} branch={branch} />
        {state.patch === 'loading' ? <LoadingLines /> : state.patch === 'ready' && <EmptyState variant="compact" title="No files changed" />}
      </div>
    )
  }

  const everything = layout.rows <= ALL_ROWS && entries.length <= ALL_FILES
  const first = everything ? 0 : Math.max(0, lastAtOrBefore(layout.tops, view.top))
  const last = everything ? entries.length - 1 : lastAtOrBefore(layout.tops, view.bottom)
  const drawn = new Set<number>()
  for (let i = first; i <= last; i++) drawn.add(i)
  entries.forEach((entry, i) => { if (entry.key === focused || entry.key === request?.key) drawn.add(i) })

  return (
    <div className={'fac-cg' + (layout.narrow ? ' is-narrow' : '')} style={{ '--fac-cg-sticky-top': stickyTop + 'px' } as CSSProperties}>
      <PaneHead state={state} barRef={bar} />
      <PatchNotice state={state} machine={machine} branch={branch} />
      <Unnamed paths={entries.flatMap(({ path }) => unnamed.has(path) ? [path] : [])} />
      {listed ? <div ref={root} className="fac-cg-list" style={{ height: layout.height }} onKeyDown={headKeys}
        onFocus={event => setFocused(event.target.closest<HTMLElement>('[data-key]')?.dataset['key'] ?? null)} onBlur={() => setFocused(null)}>
        {[...drawn].sort((a, b) => a - b).map(i => {
          const entry = entries[i]!, place = layout.entries[i]!, top = layout.tops[i]!
          return (
            <File key={entry.key} id={`${id}-${i}`} entry={entry} layout={place} top={top} unnamed={unnamed.has(entry.path)} renewed={renewed.has(entry.path)} onToggle={toggle} onWhole={setWhole}
              from={everything ? 0 : Math.min(place.height, Math.max(0, view.top - top))} to={everything ? place.height : Math.max(0, Math.min(place.height, view.bottom - top))} />
          )
        })}
      </div> : <LoadingLines />}
      {whole && <WholeLineDialog line={whole} onClose={() => setWhole(null)} />}
    </div>
  )
}
