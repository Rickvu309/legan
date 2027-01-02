import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { Block as DocBlock, Doc, DocumentVersion } from '../../../../../shared/index.ts'
import { Avatar, Button, Callout, EmptyState, Icon, SegmentedControl, Spinner, toast } from '../../../design-system/index.ts'
import { AgentMark, byline } from '../../../lib/byline/byline.tsx'
import { api, saveDocument } from '../../../lib/remote/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { patch, update, useStore } from '../../../lib/store.ts'
import { daysSinceDate, timeNow, todayLong } from './documentDates.ts'
import { cloneBlocks, touch } from './DocumentActions.tsx'
import { changeCount, diffBlocks, effectOf, movedAt } from './docDiff.ts'
import type { BlockEntry } from './docDiff.ts'
import { DeckReading } from './DeckReading.tsx'
import { restoreVersion } from './deckModel.ts'
import { keptHere, type AnySlide } from './anySlide.ts'
import { versionsOf } from './deckSlides.ts'
import { changedSentence, foldAutosaves, historyRow, isAutosave, localDeckVersions, localVersions, restoreSentence, rowOf, savedTitle, titleOnRestore, versionName, versionTitle, type HistoryEntry as Row } from './historyRows.ts'
import { diffSlides } from './runChanges.ts'
import { numbersOf } from './revisionCompare.ts'
import { dayText, timeText } from './calendar.ts'
import { restoreServerVersion, useServerVersions, useVersionContent } from './serverVersions.ts'
import { authorOf, contentOf, newestApplied, refusalText } from './versionHistory.ts'
import { Blocks, HistoryDialog, HistoryPane, HistoryRail, HistoryRow } from './HistoryParts.tsx'
import { documentMark } from '../../../lib/documentMark.ts'

type SlideEntry = ReturnType<typeof diffSlides>[number]

type Entry = BlockEntry | SlideEntry

type Content = readonly AnySlide[] | readonly DocBlock[]

type Diff = (before: Content, after: Content, history?: Parameters<typeof diffBlocks>[2]) => Entry[]

type Kind = 'deck' | 'document'

type BodyState = (ReturnType<typeof useVersionContent> | { status: 'idle' | 'ready'; error?: undefined; retry?: undefined }) & { body: Content | null }

type Day = { label: string; revs: Row[] }

const NOTHING: readonly never[] = []

const dayLabel = (date: string | undefined) => {
  const short = String(date).replace(/, \d{4}$/, '')
  const days = daysSinceDate(date)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : short
}

type DeckPreviewProps = { entries: readonly SlideEntry[]; highlight: boolean }

function DeckPreview({ entries, highlight }: DeckPreviewProps) {
  const slides = entries.map(e => e.slide)
  const changed = new Set(highlight ? entries.filter(e => e.kind === 'added' || e.kind === 'changed').map(e => e.slide.id) : [])
  const removed = new Set(entries.filter(e => e.kind === 'removed').map(e => e.slide.id))
  return <DeckReading slides={slides} changed={changed} removed={removed} />
}

export function restoreLocalBody(doc: Pick<Doc, 'id' | 'title' | 'body' | 'revisions'>, body: DocBlock[], me: string, restoredFrom?: number, title = doc.title) {
  const revs = doc.revisions ?? []
  const current = revs.find(rev => rev.applied !== false)
  const n = (revs[0]?.n ?? 0) + 1
  const stamp = { who: me, date: todayLong(), time: timeNow() }
  const keep = title !== doc.title && (savedTitle(current) !== doc.title)
  const previous = keep ? [{ ...stamp, n, title: doc.title, body: cloneBlocks(doc.body ?? []) }, ...revs] : revs
  const revision = keep ? n + 1 : n
  const reason = restoredFrom ? { reason: 'restore' as const, restoredFrom } : {}
  const restored = { ...stamp, n: revision, title, body: cloneBlocks(body), ...reason }
  patch('documents', doc.id, { title, revision, body: cloneBlocks(body), revisions: [restored, ...previous], restoredAt: Date.now(), ...touch() })
}

const serverDay = (iso: string) => {
  const at = Date.parse(iso) || 0
  const days = daysSinceDate(iso)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : dayText(at)
}

const whenOf = (v: { at?: string; date?: string; time?: string }) => (v.at ? { day: serverDay(v.at), date: dayText(Date.parse(v.at) || 0), time: timeText(Date.parse(v.at) || 0) }
  : { day: dayLabel(v.date), date: String(v.date ?? '').replace(/, \d{4}$/, ''), time: v.time })

function useBody(doc: Doc, v: Row | undefined, local: boolean, kind: Kind): BodyState {
  const loaded = useVersionContent(doc.id, v && 'source' in v ? v.source : undefined)
  if (!v) return { status: 'idle', body: null }
  if (!local) return { ...loaded, body: loaded.status === 'ready' ? contentOf(kind, loaded.version) : null }
  if (kind === 'deck') return { status: 'ready', body: versionsOf(doc).find(r => r.n === v.n)?.slides ?? NOTHING }
  return { status: 'ready', body: doc.revisions?.find(r => r.n === v.n)?.body ?? NOTHING }
}

type DocHistoryDialogProps = { doc: Doc; onClose: () => void; initialFocus?: RefObject<HTMLElement | null>; children: ReactNode }

function DocHistoryDialog({ doc, onClose, initialFocus, children }: DocHistoryDialogProps) {
  return (
    <HistoryDialog label={'History for ' + doc.title} onClose={onClose} initialFocus={initialFocus}
      title={<>History for <Icon name={documentMark(doc)} /><b>{doc.title}</b></>}>
      {children}
    </HistoryDialog>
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
  const [refreshed, setRefreshed] = useState<DocumentVersion | null>(null)
  const localDeck = local && deck ? doc.versions : undefined
  const all = useMemo((): readonly Row[] => (!local ? synced.map(v => {
    const source = refreshed?.document === doc.id && refreshed.n === v.n && (refreshed.rev ?? 0) > (v.rev ?? 0) ? refreshed : v
    return { ...source, source, author: authorOf(source, me) }
  }) : deck ? localDeckVersions(localDeck) : localVersions(doc.revisions)), [local, deck, localDeck, doc.id, doc.revisions, synced, refreshed, me])
  const autosaves = useMemo(() => new Set(all.filter(isAutosave).map(v => v.n)), [all])
  const route = useRoute()
  const addressed = route.path.endsWith('/' + doc.id) && route.query['v'] === 'history'
  const asked = addressed && /^\d+$/.test(route.query['n'] ?? '') ? Number(route.query['n']) : null
  const [picked, setPicked] = useState<number | null>(null)
  const wanted = useStore(s => s.historyAsk?.[doc.id]) ?? null
  useEffect(() => () => update(s => ({ historyAsk: Object.fromEntries(Object.entries(s.historyAsk ?? {}).filter(([key]) => key !== doc.id)) })), [doc.id])
  const selected = (addressed ? asked : picked) ?? wanted
  const [opened, setOpened] = useState<readonly number[]>([])
  const folded = useMemo(() => foldAutosaves(all, opened), [all, opened])
  const held = rowOf(folded, selected)?.n === selected ? null : selected
  const versions = useMemo(() => (held === null ? folded : foldAutosaves(all, [...opened, held])), [folded, all, opened, held])
  const [highlight, setHighlight] = useState(true)
  const [compare, setCompare] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const restoringWork = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => restoringWork.current?.abort(), [doc.id])
  const close = () => {
    restoringWork.current?.abort()
    onClose()
  }
  const [saving, setSaving] = useState(false)
  const pane = useRef<HTMLDivElement>(null)
  const chosen = useRef<HTMLButtonElement>(null)
  const saysId = useId()
  const current = newestApplied(versions)?.n
  const found = rowOf(versions, selected)
  const rev = found || versions.find(v => v.n === current) || versions[0]
  const gone = selected !== null && !!rev && !found
  const prev = rev ? versions[versions.indexOf(rev) + 1] : undefined
  const isFirst = (rev?.from ?? rev?.n) === 1
  const mine = useBody(doc, rev, local, kind)
  const before = useBody(doc, prev, local, kind)
  const failed = mine.status === 'error' ? mine : before.status === 'error' ? before : null
  const version = rev && ('source' in rev ? rev.source : deck ? versionsOf(doc).find(v => v.n === rev.n) : doc.revisions?.find(v => v.n === rev.n))
  const earlierTitle = savedTitle(version) ?? doc.title
  const restoredTitle = titleOnRestore(version, doc.title)
  const changesTitle = restoredTitle !== doc.title
  const isCurrent = rev?.n === current && !changesTitle
  const twoWays = rev && rev.n !== current && prev && prev.n !== current
  const mode = twoWays ? compare ?? 'current' : isCurrent ? 'previous' : 'current'
  const now = (deck ? slides : doc.body) ?? NOTHING
  const diff = (deck ? diffSlides : diffBlocks) as Diff
  const ready = mine.status === 'ready' && (mode === 'current' || !prev || before.status === 'ready')
  const entries = useMemo(() => {
    if (!ready) return []
    const history = !local && !deck && rev ? { documentId: doc.id, before: mode === 'previous' ? prev?.n : undefined, after: rev.n } : undefined
    const list = diff(mode === 'current' ? now : prev ? before.body! : isFirst ? NOTHING : mine.body!, mine.body!, history)
    return highlight ? list : list.filter(e => e.kind !== 'removed')
  }, [ready, mode, now, mine.body, before.body, prev, highlight, diff, local, deck, doc.id, rev, isFirst])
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
      <DocHistoryDialog doc={doc} onClose={close}>
        <EmptyState title="No saved versions yet">
          {!readOnly && <Button kind="primary" loading={saving} onClick={saveFirst}>Save version</Button>}
        </EmptyState>
      </DocHistoryDialog>
    )
  }

  const restore = async () => {
    if (local) {
      if (deck) restoreVersion(doc.id, rev.n)
      else restoreLocalBody(doc, mine.body as DocBlock[], me, rev.n, restoredTitle)
      toast('Version restored')
      onClose()
      return
    }
    if (!('source' in rev)) return
    const work = new AbortController()
    restoringWork.current = work
    setRestoring(true)
    try {
      await restoreServerVersion(doc, rev.source, { signal: work.signal })
      if (work.signal.aborted) return
      toast('Version restored')
      onClose()
    } catch (error) {
      if (work.signal.aborted) return
      toast(refusalText(error, 'restore'), { tone: 'error' })
      if ((error as { code?: string } | null)?.code === 'document_changed') {
        const signal = AbortSignal.any([work.signal, AbortSignal.timeout(10_000)])
        const updated = await api().documents.version(doc.id, rev.n, { signal }).catch(() => null) as DocumentVersion | null
        if (updated && !work.signal.aborted) setRefreshed(updated)
      }
    } finally {
      if (!work.signal.aborted) setRestoring(false)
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
  const setSelected = (n: number, open: boolean) => {
    setOpened(now => [...now, ...(rev.held ? [] : [rev.n]), ...(open ? [n] : [])])
    if (addressed) navigate(`${route.path}?v=history&n=${n}`, { replace: true })
    else setPicked(n)
  }
  const moveSelection = (step: number) => {
    const next = versions[versions.indexOf(rev) + step]
    if (next) setSelected(next.n, false)
  }
  const restoreButton = !readOnly && <>
    <i />
    <Button kind="primary" size="sm" disabled={isCurrent || restoring || !ready} onClick={restore}
      aria-describedby={saysId} title={isCurrent ? 'This is the current version' : undefined}>Restore version</Button>
  </>
  const noun = deck ? 'slide' : 'block'
  const currentEffect = ready && mode === 'current' ? effectOf(diff(now, mine.body!)) : null
  const says = !ready ? '' : mode === 'current' && currentEffect
    ? restoreSentence(named(rev), { ...currentEffect, title: changesTitle }, noun)
    : changedSentence(named(rev), prev && named(prev), isFirst) + (changesTitle ? ' Restoring this version changes the title.' : '')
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
    <HistoryRail label="Versions" onMove={moveSelection}>
      {days.map(day => (
        <div key={day.label} role="group" aria-label={day.label}>
          {day.revs.length > 1 && <div className="ws-vh-day" aria-hidden="true">{day.label}</div>}
          {day.revs.map(r => {
            const row = historyRow(r, { me, nameOf, autosaves })
            const { date, time } = whenOf(r)
            const shown = day.revs.length > 1 ? time : [date, time].filter(Boolean).join(', ')
            return (
              <HistoryRow key={r.n} picked={r.n === rev.n} chosen={chosen} autosave={isAutosave(r)} onPick={() => setSelected(r.n, true)}>
                <span className="ws-vh-when">
                  <b>{row.title}</b><span className="sr-only">, </span>
                  {day.revs.length > 1 && <span className="sr-only">{date} </span>}{shown && <span>{shown}</span>}
                  {row.number && <span><span className="sr-only">, </span>{row.number}</span>}
                  {r.n === current && <><span className="sr-only">, </span><i>Current</i></>}
                </span>
                {row.who && <span className="ws-vh-who"><span aria-hidden="true">{r.agent ? <AgentMark size={18} /> : <Avatar id={r.author as string | undefined} size={18} />}</span><span className="sr-only">, </span><span>{byline(r.agent && r.author === me ? 'you' : row.who, r.agent)}</span></span>}
                {row.note && <span className="ws-vh-note"><span className="sr-only">, </span>{row.note}</span>}
              </HistoryRow>
            )
          })}
        </div>
      ))}
    </HistoryRail>
  )
  const numbers = deck ? [] : numbersOf(entries as readonly BlockEntry[])
  return (
    <DocHistoryDialog doc={doc} onClose={close} initialFocus={chosen}>
      <div className="ws-vh-body">
        <HistoryPane title={<h1 className="ws-vh-title type-title">{earlierTitle}</h1>} label={versionTitle(rev, whenOf(rev).time)} total={highlight ? changeCount(entries) : 0} moved={highlight ? movedAt(entries) : undefined} shown={entries}
          highlight={highlight} setHighlight={setHighlight} pane={pane} head={head} restore={restoreButton}>
          {at => state ?? (deck ? <DeckPreview entries={entries as readonly SlideEntry[]} highlight={highlight} />
            : <Blocks entries={entries as readonly BlockEntry[]} highlight={highlight} numbers={numbers} at={at} />)}
        </HistoryPane>
        {rail}
      </div>
    </DocHistoryDialog>
  )
}
