import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode, RefObject } from 'react'
import type { Block as DocBlock, Doc, DocumentVersion } from '../../../../../shared/index.ts'
import { Avatar, Button, Callout, Dialog, EmptyState, Icon, IconButton, SegmentedControl, Spinner, Toggle, reduced, toast } from '../../../design-system/index.ts'
import { flushDocument, saveDocument } from '../../../lib/remote/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { patch, update, useStore } from '../../../lib/store.ts'
import { daysSinceDate, timeNow, todayLong } from './documentDates.ts'
import { cloneBlocks, touch } from './DocumentActions.tsx'
import { blockText, changeCount, diffBlocks, effectOf } from './docDiff.ts'
import { DeckReading } from './DeckReading.tsx'
import { restoreVersion } from './deckModel.ts'
import { keptHere, type AnySlide } from './anySlide.ts'
import { versionsOf } from './deckSlides.ts'
import { changedSentence, foldAutosaves, historyRow, isAutosave, localDeckVersions, localVersions, restoreSentence, versionName, versionTitle } from './historyRows.ts'
import { numericColumns } from './docxText.ts'
import { safeHref, toHtml } from './richText.ts'
import type { Run } from './richText.ts'
import { cellRuns } from './tableCells.ts'
import { diffSlides } from './runChanges.ts'
import { dayText, timeText } from './calendar.ts'
import { restoreServerVersion, useServerVersions, useVersionContent } from './serverVersions.ts'
import { authorOf, contentOf, newestApplied, refusalText } from './versionHistory.ts'
import './DocHistory.css'
import { documentMark } from '../../../lib/documentMark.ts'

type BlockEntry = ReturnType<typeof diffBlocks>[number]

type SlideEntry = ReturnType<typeof diffSlides>[number]

type Entry = BlockEntry | SlideEntry

type Content = readonly AnySlide[] | readonly DocBlock[]

type Diff = (before: Content, after: Content) => Entry[]

type Row = ReturnType<typeof localVersions>[number] | ReturnType<typeof localDeckVersions>[number] | (DocumentVersion & { author: string | null })

type Wanted = Parameters<typeof useVersionContent>[1]

type Kind = 'deck' | 'document'

type BodyState = (ReturnType<typeof useVersionContent> | { status: 'idle' | 'ready'; error?: undefined; retry?: undefined }) & { body: Content | null }

type Day = { label: string; revs: Row[] }

const NOTHING: readonly never[] = []

const dayLabel = (date: string | undefined) => {
  const short = String(date).replace(/, \d{4}$/, '')
  const days = daysSinceDate(date)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : short
}

function RunText({ runs }: { runs: Run[] }) {
  const open = (e: MouseEvent<HTMLSpanElement>) => {
    const href = safeHref((e.target as Element).closest('a')?.getAttribute('href'))
    if (!href) return
    e.preventDefault()
    window.open(href.startsWith('#') ? location.pathname + href : href, '_blank', 'noopener,noreferrer')
  }
  return <span onClick={open} dangerouslySetInnerHTML={{ __html: toHtml(runs) }} />
}

type TextProps = { entry: BlockEntry; highlight: boolean }

function Text({ entry, highlight }: TextProps) {
  if (entry.kind !== 'changed' || !highlight) return blockText(entry.block)
  return entry.parts.map((part, i) => part.kind === 'ins' ? <ins key={i}>{part.text}</ins>
    : part.kind === 'del' ? <del key={i}>{part.text}</del> : part.text)
}

const LISTS: readonly string[] = ['li', 'ol', 'check']
const kindOfBlock = (b: DocBlock) => b.type === 'h' ? 'h' + (b.level || 2) : LISTS.includes(b.type) ? 'list' : b.type

type BlockProps = { entry: BlockEntry; highlight: boolean; number: number | undefined; change: number | undefined; active: boolean }

function Block({ entry, highlight, number, change, active }: BlockProps) {
  const b = entry.block
  const mark = highlight && entry.kind !== 'same' ? ' is-' + entry.kind : ''
  const props = { className: 'ws-vh-b wx-' + kindOfBlock(b) + mark + (active ? ' is-active' : ''), 'data-change': change }
  if (b.type === 'table') {
    const numeric = numericColumns(b.rows), runs = cellRuns(b)
    return (
      <div {...props}>
        <table className="ws-vh-table"><tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((_, c) => { const Cell = r ? 'td' : 'th'; return <Cell key={c} data-number={numeric[c] ? '' : undefined}><RunText runs={runs(r, c)} /></Cell> })}</tr>)}</tbody></table>
      </div>
    )
  }
  if (b.type === 'issue' || b.type === 'doc') {
    return <div {...props}><span className="ws-vh-link"><Icon name={b.type === 'issue' ? 'issue' : 'docRow'} />{b.ref}</span></div>
  }
  const text = <Text entry={entry} highlight={highlight} />
  if (b.type === 'h') return <div {...props}><h2 className={(b.level || 2) === 2 ? 'type-editor-heading' : undefined}>{text}</h2></div>
  const lead = b.type === 'li' ? <span className="ws-vh-dot" /> : b.type === 'ol' ? <span className="ws-vh-num">{number}.</span>
    : b.type === 'check' ? <span className={'ws-vh-check' + (b.done ? ' done' : '')}>{b.done && <Icon name="check" />}</span> : null
  return <div {...props}><p className={'type-reading' + (lead ? ' ws-vh-item' : '')}>{lead}<span>{text}</span></p></div>
}

const MARKS = '[data-change], .dr-slide[data-changed], .dr-slide[data-removed]'

function scrollToChange(root: HTMLElement | null, i: number) {
  root?.querySelectorAll(MARKS)[i]?.scrollIntoView({ block: 'center', behavior: reduced() ? 'instant' : 'smooth' })
}

type DeckPreviewProps = { entries: readonly SlideEntry[]; highlight: boolean }

function DeckPreview({ entries, highlight }: DeckPreviewProps) {
  const slides = entries.map(e => e.slide)
  const changed = new Set(highlight ? entries.filter(e => e.kind === 'added' || e.kind === 'changed').map(e => e.slide.id) : [])
  const removed = new Set(entries.filter(e => e.kind === 'removed').map(e => e.slide.id))
  return <DeckReading slides={slides} changed={changed} removed={removed} />
}

type ChangeStepsProps = { total: number; at: number; onGo: (at: number) => void }

export function ChangeSteps({ total, at, onGo }: ChangeStepsProps) {
  return (
    <>
      <span className="ws-vh-count" aria-live="polite">{total ? at + 1 : 0}<span> of {total}</span></span>
      <IconButton icon="chevronDown" className="ws-vh-up" label="Previous change" disabled={at <= 0} onClick={() => onGo(at - 1)} />
      <IconButton icon="chevronDown" label="Next change" disabled={at >= total - 1} onClick={() => onGo(at + 1)} />
    </>
  )
}

type HistoryViewProps = {
  doc: Doc
  deck: boolean
  entries: readonly Entry[]
  highlight: boolean
  setHighlight: (on: boolean) => void
  pane: RefObject<HTMLDivElement | null>
  bar: { state: ReactNode; restore: ReactNode }
  head: ReactNode
  label: string
}

function HistoryView({ doc, deck, entries, highlight, setHighlight, pane, bar, head, label }: HistoryViewProps) {
  const toggleId = useId()
  const [at, setAt] = useState(0)
  const total = highlight ? changeCount(entries) : 0
  let count = 0, change = -1
  const numbers = deck ? [] : (entries as readonly BlockEntry[]).map(e => (e.block.type === 'ol' && e.kind !== 'removed' ? ++count : (count = 0)))
  useLayoutEffect(() => {
    setAt(0)
    if (!pane.current) return
    pane.current.scrollTop = 0
  }, [entries]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (i: number) => {
    setAt(i)
    scrollToChange(pane.current, i)
  }
  return (
    <div className="ws-vh-main">
      {head}
      <div className="ws-vh-doc" ref={pane} tabIndex={0} role="region" aria-label={label}>
        <h1 className="ws-vh-title type-title">{doc.title}</h1>
        {bar.state ?? (deck ? <DeckPreview entries={entries as readonly SlideEntry[]} highlight={highlight} /> : (entries as readonly BlockEntry[]).map((entry, i) => {
          if (entry.kind !== 'same' && highlight) change++
          return <Block key={entry.kind + i} entry={entry} highlight={highlight} number={numbers[i]}
            change={entry.kind !== 'same' && highlight ? change : undefined} active={entry.kind !== 'same' && change === at} />
        }))}
      </div>
      <div className="ws-vh-bar" role="toolbar" aria-label="History">
        <Toggle id={toggleId} size="lg" checked={highlight} onChange={setHighlight} />
        <label htmlFor={toggleId}>Highlight changes</label>
        <ChangeSteps total={total} at={at} onGo={go} />
        {bar.restore}
      </div>
    </div>
  )
}

export function restoreLocalBody(doc: Pick<Doc, 'id' | 'revisions'>, body: DocBlock[], me: string, restoredFrom?: number) {
  const revs = doc.revisions ?? []
  const n = (revs[0]?.n ?? 0) + 1
  const reason = restoredFrom ? { reason: 'restore' as const, restoredFrom } : {}
  patch('documents', doc.id, { revision: n, body: cloneBlocks(body), revisions: [{ n, who: me, date: todayLong(), time: timeNow(), body: cloneBlocks(body), ...reason }, ...revs], restoredAt: Date.now(), ...touch() })
}

const serverDay = (iso: string) => {
  const at = Date.parse(iso) || 0
  const days = daysSinceDate(iso)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : dayText(at)
}

const whenOf = (v: { at?: string; date?: string; time?: string }) => (v.at ? { day: serverDay(v.at), date: dayText(Date.parse(v.at) || 0), time: timeText(Date.parse(v.at) || 0) }
  : { day: dayLabel(v.date), date: String(v.date ?? '').replace(/, \d{4}$/, ''), time: v.time })

function useBody(doc: Doc, v: Row | undefined, local: boolean, kind: Kind): BodyState {
  const loaded = useVersionContent(doc.id, local ? undefined : v as Wanted)
  if (!v) return { status: 'idle', body: null }
  if (!local) return { ...loaded, body: loaded.status === 'ready' ? contentOf(kind, loaded.version) : null }
  if (kind === 'deck') return { status: 'ready', body: versionsOf(doc).find(r => r.n === v.n)?.slides ?? NOTHING }
  return { status: 'ready', body: doc.revisions?.find(r => r.n === v.n)?.body ?? NOTHING }
}

type HistoryDialogProps = { doc: Doc; onClose: () => void; initialFocus?: RefObject<HTMLElement | null>; children: ReactNode }

function HistoryDialog({ doc, onClose, initialFocus, children }: HistoryDialogProps) {
  return (
    <Dialog className="ws-vh" width={1020} top={59} onClose={onClose} label={'History for ' + doc.title} initialFocus={initialFocus}
      title={<span className="ws-vh-head">History for <Icon name={documentMark(doc)} /><b>{doc.title}</b></span>}>
      {children}
    </Dialog>
  )
}

type Props = { doc: Doc; slides?: readonly AnySlide[] | undefined; readOnly?: boolean | undefined; onClose: () => void }

export function DocHistory({ doc, slides = doc.slides, readOnly, onClose }: Props) {
  const local = keptHere(doc)
  const deck = doc.kind === 'deck'
  const kind: Kind = deck ? 'deck' : 'document'
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  const synced = useServerVersions(doc.id)
  const localDeck = local && deck ? doc.versions : undefined
  const all = useMemo((): readonly Row[] => (!local ? synced.map(v => ({ ...v, author: authorOf(v, me) }))
    : deck ? localDeckVersions(localDeck) : localVersions(doc.revisions)), [local, deck, localDeck, doc.revisions, synced, me])
  const versions = useMemo(() => foldAutosaves(all), [all])
  const autosaves = useMemo(() => new Set(all.filter(isAutosave).map(v => v.n)), [all])
  const route = useRoute()
  const addressed = route.path === `/document/${doc.id}` && route.query['v'] === 'history'
  const asked = addressed && /^\d+$/.test(route.query['n'] ?? '') ? Number(route.query['n']) : null
  const [picked, setPicked] = useState<number | null>(null)
  const wanted = useStore(s => s.historyAsk?.[doc.id]) ?? null
  useEffect(() => () => update(s => ({ historyAsk: Object.fromEntries(Object.entries(s.historyAsk ?? {}).filter(([key]) => key !== doc.id)) })), [doc.id])
  const selected = (addressed ? asked : picked) ?? wanted
  const setSelected = (n: number) => (addressed ? navigate(`/document/${doc.id}?v=history&n=${n}`, { replace: true }) : setPicked(n))
  const [highlight, setHighlight] = useState(true)
  const [compare, setCompare] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [saving, setSaving] = useState(false)
  const pane = useRef<HTMLDivElement>(null)
  const chosen = useRef<HTMLButtonElement>(null)
  const saysId = useId()
  const current = newestApplied(versions)?.n
  const rev = versions.find(v => v.n === selected) || versions.find(v => v.n === current) || versions[0]
  const gone = selected !== null && !!rev && rev.n !== selected
  const prev = rev ? versions[versions.indexOf(rev) + 1] : undefined
  const mine = useBody(doc, rev, local, kind)
  const before = useBody(doc, prev, local, kind)
  const failed = mine.status === 'error' ? mine : before.status === 'error' ? before : null
  const twoWays = rev && rev.n !== current && prev && prev.n !== current
  const mode = twoWays ? compare ?? 'current' : rev?.n === current ? 'previous' : 'current'
  const now = (deck ? slides : doc.body) ?? NOTHING
  const diff = (deck ? diffSlides : diffBlocks) as Diff
  const ready = mine.status === 'ready' && (mode === 'current' || !prev || before.status === 'ready')
  const entries = useMemo(() => {
    if (!ready) return []
    const list = diff(mode === 'current' ? now : prev ? before.body! : NOTHING, mine.body!)
    return highlight ? list : list.filter(e => e.kind !== 'removed')
  }, [ready, mode, now, mine.body, before.body, prev, highlight, diff])
  const nameOf = (id: string) => people.find(p => p.id === id)?.name
  const named = (v: Row) => versionName(v, whenOf(v).time)

  const saveFirst = async () => {
    setSaving(true)
    try {
      await saveDocument(doc.id, { newVersion: true })
    } catch (error) {
      toast(refusalText(error, 'save'), { tone: 'error' })
    } finally {
      setSaving(false)
    }
  }

  if (!rev) {
    return (
      <HistoryDialog doc={doc} onClose={onClose}>
        <EmptyState title="No saved versions yet" text="Save a version to keep this point in the history.">
          {!readOnly && <Button kind="primary" loading={saving} onClick={saveFirst}>Save version</Button>}
        </EmptyState>
      </HistoryDialog>
    )
  }

  const restore = async () => {
    if (local) {
      if (deck) restoreVersion(doc.id, rev.n)
      else restoreLocalBody(doc, mine.body as DocBlock[], me, rev.n)
      toast('Version restored')
      onClose()
      return
    }
    setRestoring(true)
    try {
      await flushDocument(doc.id)
      await restoreServerVersion(doc.id, rev.n)
      toast('Version restored')
      onClose()
    } catch (error) {
      toast(refusalText(error, 'restore'), { tone: 'error' })
      setRestoring(false)
    }
  }
  const state = failed
    ? <Callout tone="error" title={`Couldn’t load ${named(failed === mine ? rev : prev!)}`}>{refusalText(failed.error, 'load it')} <Button kind="secondary" size="sm" onClick={failed.retry}>Try again</Button></Callout>
    : !ready ? <Spinner size="sm" delayed label={`Loading ${named(rev)}`} /> : null
  const days = versions.reduce<Day[]>((out, r) => {
    const label = whenOf(r).day
    if (out.at(-1)?.label !== label) out.push({ label, revs: [] })
    out.at(-1)!.revs.push(r)
    return out
  }, [])
  const moveSelection = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const list = e.currentTarget
    const i = versions.indexOf(rev) + (e.key === 'ArrowDown' ? 1 : -1)
    if (versions[i]) setSelected(versions[i].n)
    requestAnimationFrame(() => list.querySelector<HTMLElement>('[aria-selected=true]')?.focus())
  }
  const restoreButton = !readOnly && <>
    <i />
    <Button kind="primary" size="sm" disabled={rev.n === current || restoring || !ready} onClick={restore}
      aria-describedby={saysId} title={rev.n === current ? 'This is the current version' : undefined}>Restore version</Button>
  </>
  const says = !ready ? '' : mode === 'current' ? restoreSentence(named(rev), effectOf(diff(now, mine.body!)), deck ? 'slide' : 'block') : changedSentence(named(rev), prev && named(prev))
  const head = (
    <div className="ws-vh-top">
      <div className="ws-vh-says">
        {gone && <p className="ws-vh-gone" role="status">There is no version {selected}. Showing the current one.</p>}
        <p id={saysId} aria-live="polite">{says}</p>
      </div>
      {twoWays
        ? <div className="ws-vh-compare">
            <span aria-hidden="true">Compare with</span>
            <SegmentedControl variant="pills" label="Compare with" value={mode} onChange={setCompare}
              options={[{ id: 'current', label: deck ? 'Current deck' : 'Current text' }, { id: 'previous', label: versionTitle(prev!, whenOf(prev!).time) }]} />
          </div>
        : mode === 'current' && <span className="ws-vh-compare">{deck ? 'Compared with the current deck' : 'Compared with the current text'}</span>}
    </div>
  )
  const rail = (
    <div className="ws-vh-rail" role="listbox" aria-label="Versions" onKeyDown={moveSelection}>
      {days.map(day => (
        <div key={day.label} role="group" aria-label={day.label}>
          {day.revs.length > 1 && <div className="ws-vh-day" aria-hidden="true">{day.label}</div>}
          {day.revs.map(r => {
            const row = historyRow(r, { me, nameOf, autosaves })
            const { date, time } = whenOf(r)
            const shown = day.revs.length > 1 ? time : [date, time].filter(Boolean).join(', ')
            return (
              // oxlint-disable-next-line outtrue/no-rebuilt-primitives
              <button key={r.n} role="option" aria-selected={r.n === rev.n} tabIndex={r.n === rev.n ? 0 : -1}
                ref={r.n === rev.n ? chosen : undefined} className={'ws-vh-rev' + (isAutosave(r) ? ' is-autosave' : '')} onClick={() => setSelected(r.n)}>
                <span className="ws-vh-when">
                  <b>{row.title}</b><span className="sr-only">, </span>
                  {day.revs.length > 1 && <span className="sr-only">{date} </span>}{shown && <span>{shown}</span>}
                  {r.n === current && <><span className="sr-only">, </span><i>Current</i></>}
                </span>
                {row.who && <span className="ws-vh-who"><span aria-hidden="true"><Avatar id={r.author as string | undefined} size={18} /></span><span className="sr-only">, </span><span>{row.who}</span></span>}
                {row.note && <span className="ws-vh-note"><span className="sr-only">, </span>{row.note}</span>}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
  return (
    <HistoryDialog doc={doc} onClose={onClose} initialFocus={chosen}>
      <div className="ws-vh-body">
        <HistoryView doc={doc} deck={deck} label={versionTitle(rev, whenOf(rev).time)} entries={entries} highlight={highlight} setHighlight={setHighlight} pane={pane}
          head={head} bar={{ state, restore: restoreButton }} />
        {rail}
      </div>
    </HistoryDialog>
  )
}
