import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Callout, EmptyState, Spinner } from '../../../design-system/index.ts'
import { dayText } from './calendar.ts'
import { effectOf, movedAt } from './docDiff.ts'
import { Blocks, HistoryDialog, HistoryPane, HistoryRail, HistoryRow, Text } from './HistoryParts.tsx'
import { compareRevisions, comparedWith, comparisonSentence, numbersOf } from './revisionCompare.ts'
import type { RevisionComparison, RevisionContent, RevisionEntry, RevisionPick } from './revisionCompare.ts'
import { foldAutosaves, isAutosave, restoreSentence } from './historyRows.ts'
import './RevisionDialog.css'

type SavedPick = `v${number}`
type Pick = RevisionPick | SavedPick
type StoredPick = Exclude<Pick, 'now'>

type SavedRow = { n: number; at: string; reason: string; kept: false; mark: string; name: string; note: string }

type FactoryHistory = {
  versions: readonly SavedRow[]
  current: RevisionContent
  load: (n: number, signal: AbortSignal) => Promise<RevisionContent & { mark: string }>
  refresh: (n?: number) => void
  order: (a: { at: string; n: number; kind: string }, b: { at: string; n: number; kind: string }) => number
  forNow: (n: number, content: RevisionContent) => RevisionContent
  status: ReactNode
  more: ReactNode
}

function effects(name: string, comparison: RevisionComparison): string {
  const criteria = effectOf(comparison.criteria)
  const count = (n: number) => `${n} ${n === 1 ? 'criterion' : 'criteria'}`
  const fields = [
    comparison.title.kind === 'changed' && comparison.title.block.type === 'h' && comparison.title.block.text.trim() && 'brings back the title',
    criteria.takesOut && `takes out ${count(criteria.takesOut)}`,
    criteria.bringsBack && `brings back ${count(criteria.bringsBack)}`,
    criteria.rewrites && `rewrites ${count(criteria.rewrites)}`,
    comparison.moved && 'changes the order of the criteria',
  ].filter(Boolean)
  const words = fields.length < 2 ? fields[0] : `${fields.slice(0, -1).join(', ')} and ${fields.at(-1)}`
  const body = comparison.body.some(entry => entry.kind !== 'same') ? restoreSentence(name, effectOf(comparison.body)) : ''
  return [body, words && `Restoring ${words}.`].filter(Boolean).join(' ')
}

type Restore = {
  busy: boolean
  blocked: (pick: StoredPick, mark: string | undefined) => boolean
  problem: string
  note: (pick: StoredPick) => string
  same: (pick: StoredPick, content: RevisionContent) => boolean
  retrying: (pick: StoredPick, mark: string | undefined) => boolean
  run: (pick: StoredPick, content: RevisionContent, mark: string | undefined) => void
}

const savedPick = (n: number): SavedPick => `v${n}`

type Load = (n: number, signal: AbortSignal) => Promise<RevisionContent>

type RevisionDialogProps = {
  title: string
  revisions: RevisionEntry[]
  approved: number | null
  now: RevisionContent | null
  nowName?: { name: string; note: string }
  load: Load
  initial?: Pick
  history?: FactoryHistory
  restore?: Restore
  onClose: () => void
}

function useRevisions(load: Load, loadVersion: FactoryHistory['load'] | undefined, first: string | number | null, second: number | null) {
  const cache = useRef(new Map<string | number, RevisionContent | 'failed' | 'changed'>())
  const [loaded, setLoaded] = useState<ReadonlyMap<string | number, RevisionContent | 'failed' | 'changed'>>(cache.current)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    for (const n of new Set([first, second])) {
      if (n === null || cache.current.has(n)) continue
      const settle = (result: RevisionContent | 'failed' | 'changed') => {
        if (controller.signal.aborted) return
        cache.current = new Map(cache.current).set(n, result)
        setLoaded(cache.current)
      }
      if (typeof n === 'number') load(n, controller.signal).then(settle, () => settle('failed'))
      else {
        const split = n.indexOf(':')
        const mark = n.slice(split + 1)
        loadVersion!(Number(n.slice(1, split)), controller.signal).then(
          version => settle(mark && version.mark !== mark ? 'changed' : version),
          () => settle('failed'),
        )
      }
    }
    return () => controller.abort()
  }, [first, second, load, loadVersion, attempt])
  const retry = () => {
    cache.current = new Map([...cache.current].filter(([, result]) => result !== 'failed' && result !== 'changed'))
    setLoaded(cache.current)
    setAttempt(n => n + 1)
  }
  return { loaded, retry }
}

type RevisionTextProps = { comparison: RevisionComparison; highlight: boolean; at: number; untitled?: boolean | undefined }

function RevisionText({ comparison: { body, criteria, title }, highlight, at, untitled }: RevisionTextProps) {
  const inTitle = highlight && title.kind !== 'same' ? 1 : 0
  const inBody = highlight ? body.filter(e => e.kind !== 'same').length : 0
  return (
    <>
      <h1 className={'ws-vh-title type-title ws-vh-b' + (inTitle ? ' is-changed' : '') + (inTitle && at === 0 ? ' is-active' : '')} data-change={inTitle ? 0 : undefined}>
        {untitled && title.block.type === 'h' && !title.block.text.trim() ? 'Untitled' : <Text entry={title} highlight={highlight} />}
      </h1>
      <Blocks entries={body} highlight={highlight} numbers={numbersOf(body)} at={at} from={inTitle} />
      {criteria.length > 0 && <>
        <div className="ws-vh-b wx-h2"><h2 className="type-editor-heading">Acceptance criteria</h2></div>
        <Blocks entries={criteria} highlight={highlight} numbers={numbersOf(criteria)} at={at} from={inTitle + inBody} />
      </>}
    </>
  )
}

type RailRow = { pick: Pick; note: string; autosave?: boolean; held?: number }

function historyRows(revisions: RevisionEntry[], versions: FactoryHistory['versions'], opened: readonly number[], requested: Pick | undefined, order: FactoryHistory['order']): RailRow[] {
  const autosaves = versions.filter(isAutosave)
  const requestedAutosave = typeof requested === 'string' && requested !== 'now' ? Number(requested.slice(1)) : null
  const folded = foldAutosaves(autosaves, opened)
  const hidden = requestedAutosave !== null && autosaves.some(v => v.n === requestedAutosave) && !folded.some(v => v.n === requestedAutosave)
  const saved = hidden ? foldAutosaves(autosaves, [...opened, requestedAutosave]) : folded
  return [
    ...revisions.map(r => ({ at: r.at, n: r.n, kind: 'revision', pick: r.n, note: `${r.note}, ${dayText(Date.parse(r.at) || 0)}` })),
    ...[...saved, ...versions.filter(v => !isAutosave(v))].map(v => ({
      at: v.at, n: v.n, kind: 'version', pick: savedPick(v.n), note: 'held' in v && v.held ? `${v.note}, Show all ${v.held}` : v.note,
      autosave: isAutosave(v), ...('held' in v && typeof v.held === 'number' && { held: v.held }),
    })),
  ].toSorted(order)
}

export function RevisionDialog({ title, revisions, approved, now, nowName, load, initial, history, restore, onClose }: RevisionDialogProps) {
  const [picked, setPicked] = useState(initial)
  const [opened, setOpened] = useState<number[]>([])
  const [limit, setLimit] = useState(20)
  const [highlight, setHighlight] = useState(true)
  const pane = useRef<HTMLDivElement>(null)
  const chosen = useRef<HTMLButtonElement>(null)
  const saysId = useId()
  const problem = restore?.problem
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (problem) alert.current?.focus({ preventScroll: true })
  }, [problem])
  const nameOf = (one: Pick) => one === 'now' ? nowName?.name ?? 'Now' : typeof one === 'number' ? `Revision ${one}`
    : history?.versions.find(v => savedPick(v.n) === one)?.name ?? 'Saved version'
  const rows: RailRow[] = [
    ...(now ? [{ pick: 'now' as const, note: nowName?.note ?? (approved === null && revisions[0] ? `Edited since revision ${revisions[0].n}` : 'Not approved yet') }] : []),
    ...(history ? historyRows(revisions, history.versions, opened, picked, history.order) : revisions.map(r => ({ pick: r.n, note: `${r.note}, ${dayText(Date.parse(r.at) || 0)}` }))),
  ]
  const requested = typeof picked === 'string' && picked !== 'now' ? picked : undefined
  if (requested && !rows.some(row => row.pick === requested)) rows.push({ pick: requested, note: '' })
  const pick = rows.find(row => row.pick === picked)?.pick ?? rows[0]?.pick
  const shown = history ? rows.slice(0, Math.max(limit, rows.findIndex(row => row.pick === pick) + 1)) : rows
  const past = pick !== undefined && pick !== 'now' ? pick : null
  const base = pick === undefined || (history && past !== null) || typeof pick === 'string' && pick !== 'now' ? null : comparedWith(pick, revisions, approved)
  const version = typeof past === 'string' ? history?.versions.find(v => savedPick(v.n) === past) : undefined
  const key = typeof past === 'string' ? `${past}:${version?.mark ?? ''}` : past
  const { loaded, retry } = useRevisions(load, history?.load, key, highlight ? base : null)
  const content = pick === 'now' ? now : key === null ? null : loaded.get(key)
  const mismatch = content === 'changed'
  const earlier = highlight && base !== null ? loaded.get(base) : null
  const forNow = history?.forNow
  const beforeNow = useMemo(() => forNow && base !== null && earlier && earlier !== 'failed' && earlier !== 'changed'
    ? forNow(base, earlier) : earlier, [forNow, base, earlier])
  const before = history && past !== null ? history.current : beforeNow
  const waiting = content === undefined || (content !== 'failed' && before === undefined)
  const comparison = useMemo(() => content && content !== 'failed' && content !== 'changed' && before !== undefined
    ? compareRevisions(before === 'failed' || before === 'changed' ? null : before, content) : null, [content, before])
  const plain = useMemo(() => content && content !== 'failed' && content !== 'changed' ? compareRevisions(null, content) : null, [content])

  if (pick === undefined) {
    return (
      <HistoryDialog label={title} title={<b>{title}</b>} onClose={onClose}>
        {history?.status ?? <EmptyState title={history ? 'No earlier texts yet' : 'No revisions yet'} />}
      </HistoryDialog>
    )
  }

  const compared = highlight && before !== 'failed'
  const total = compared ? comparison?.total ?? 0 : 0
  const tryAgain = () => {
    pane.current?.focus({ preventScroll: true })
    retry()
  }
  const failure = content === 'failed' ? (typeof past === 'number' ? 'This revision didn’t load.' : 'This version didn’t load.')
    : content && before === 'failed' ? `Revision ${base} didn’t load, so changes aren’t highlighted.` : null
  const target = past !== null && content && content !== 'failed' && content !== 'changed' && (typeof past === 'number' || version)
    ? { past, content, mark: version?.mark } : null
  const name = nameOf(pick)
  const shortName = name[0]!.toLowerCase() + name.slice(1)
  const same = target && restore?.same(target.past, target.content)
  const says = history && past !== null && comparison
    ? !restore ? 'Compared with the current text.' : same ? 'This version has the same text as now.' : effects(shortName, comparison)
    : comparison && (pick === 'now' || typeof pick === 'number') ? comparisonSentence({ pick, base, approved, highlight: compared, total, moved: comparison.moved }) : ''
  const press = restore && target && <><i /><Button kind="primary" size="sm" aria-label={`Restore version, ${name}${typeof pick === 'string' && pick !== 'now' ? `, ${history?.versions.find(v => savedPick(v.n) === pick)?.note ?? ''}` : ''}`} aria-describedby={saysId}
    loading={restore.busy} disabled={restore.blocked(target.past, target.mark) || !!same && !restore.retrying(target.past, target.mark)} onClick={() => restore.run(target.past, target.content, target.mark)}>Restore version</Button></>
  const move = (step: number) => {
    const next = shown[shown.findIndex(row => row.pick === pick) + step]
    if (next) setPicked(next.pick)
  }
  const more = history && (shown.length < rows.length
    ? <Button kind="ghost" size="sm" onClick={() => setLimit(shown.length + 20)}>Show more</Button>
    : history.more)

  const rail = (
    <HistoryRail label={history ? 'Versions' : 'Revisions'} onMove={move}>
      {shown.map(row => (
        <HistoryRow key={row.pick} picked={row.pick === pick} chosen={chosen} autosave={row.autosave ?? false} onPick={() => {
          if (row.held) setOpened(old => [...old, Number(String(row.pick).slice(1))])
          setPicked(row.pick)
        }}>
          <span className="ws-vh-when">
            <b>{nameOf(row.pick)}</b>
            {row.pick === approved && <><span className="sr-only">, </span><i>Approved</i></>}
          </span>
          <span className="ws-vh-note"><span className="sr-only">, </span>{row.note}</span>
        </HistoryRow>
      ))}
    </HistoryRail>
  )

  return (
    <HistoryDialog className={history ? 'ws-vr ws-vr-spec' : 'ws-vr'} label={title} title={<b title={title}>{title}</b>} onClose={onClose} initialFocus={!history || shown.length <= 5 ? chosen : pane}>
      <div className="ws-vh-body">
        <HistoryPane title={null} label={name} total={total} moved={compared && comparison ? movedAt([comparison.title, ...comparison.body, ...comparison.criteria]) : undefined} shown={`${pick} ${highlight} ${waiting}`} highlight={highlight} setHighlight={setHighlight} pane={pane}
          restore={press} head={<div className="ws-vh-top">{history
            ? <div className="ws-vh-says" aria-live="polite"><p id={saysId}>{says}{restore && target && ` ${restore.note(target.past)}`}</p>{problem && <p ref={alert} tabIndex={-1}>{problem}</p>}</div>
            : <p className="ws-vh-says" aria-live="polite">{says}</p>}</div>}>
          {at => <>
            {mismatch && <Callout tone="pending" title="This version has changed."><Button kind="secondary" size="sm" onClick={() => { retry(); history?.refresh(version?.n) }}>Refresh history</Button></Callout>}
            {failure && <Callout tone="error" role="alert" title={failure}><Button kind="secondary" size="sm" onClick={tryAgain}>Try again</Button></Callout>}
            {waiting && <Spinner key={pick} size="sm" delayed label={`Loading ${name.toLowerCase()}`} />}
            {!waiting && comparison && <RevisionText comparison={compared || !history ? comparison : plain!} highlight={compared} at={at} untitled={!!history} />}
          </>}
        </HistoryPane>
        {history ? <div className="ws-vr-history">{rail}{history.status}{more}</div> : rail}
      </div>
    </HistoryDialog>
  )
}
