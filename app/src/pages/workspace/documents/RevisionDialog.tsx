import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Callout, EmptyState, Spinner } from '../../../design-system/index.ts'
import { dayText } from './calendar.ts'
import { movedAt } from './docDiff.ts'
import { Blocks, HistoryDialog, HistoryPane, HistoryRail, HistoryRow, Text } from './HistoryParts.tsx'
import { compareRevisions, comparedWith, comparisonSentence, numbersOf } from './revisionCompare.ts'
import type { RevisionComparison, RevisionContent, RevisionEntry, RevisionPick } from './revisionCompare.ts'
import './RevisionDialog.css'

type Load = (n: number, signal: AbortSignal) => Promise<RevisionContent>

type RevisionDialogProps = {
  title: string
  revisions: RevisionEntry[]
  approved: number | null
  now: RevisionContent | null
  nowName?: { name: string; note: string }
  load: Load
  initial?: RevisionPick
  onClose: () => void
}

function useRevisions(load: Load, wanted: readonly number[]) {
  const [loaded, setLoaded] = useState<ReadonlyMap<number, RevisionContent | 'failed'>>(() => new Map())
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    for (const n of wanted) {
      if (loaded.has(n)) continue
      const settle = (result: RevisionContent | 'failed') => {
        if (!controller.signal.aborted) setLoaded(all => new Map(all).set(n, result))
      }
      load(n, controller.signal).then(settle, () => settle('failed'))
    }
    return () => controller.abort()
  }, [wanted.join(), attempt]) // eslint-disable-line react-hooks/exhaustive-deps
  const retry = () => {
    setLoaded(all => new Map([...all].filter(([, result]) => result !== 'failed')))
    setAttempt(n => n + 1)
  }
  return { loaded, retry }
}

type RevisionTextProps = { comparison: RevisionComparison; highlight: boolean; at: number }

function RevisionText({ comparison: { body, criteria, title }, highlight, at }: RevisionTextProps) {
  const inTitle = highlight && title.kind !== 'same' ? 1 : 0
  const inBody = highlight ? body.filter(e => e.kind !== 'same').length : 0
  return (
    <>
      <h1 className={'ws-vh-title type-title ws-vh-b' + (inTitle ? ' is-changed' : '') + (inTitle && at === 0 ? ' is-active' : '')} data-change={inTitle ? 0 : undefined}>
        <Text entry={title} highlight={highlight} />
      </h1>
      <Blocks entries={body} highlight={highlight} numbers={numbersOf(body)} at={at} from={inTitle} />
      {criteria.length > 0 && <>
        <div className="ws-vh-b wx-h2"><h2 className="type-editor-heading">Acceptance criteria</h2></div>
        <Blocks entries={criteria} highlight={highlight} numbers={numbersOf(criteria)} at={at} from={inTitle + inBody} />
      </>}
    </>
  )
}

export function RevisionDialog({ title, revisions, approved, now, nowName, load, initial, onClose }: RevisionDialogProps) {
  const nameOf = (one: RevisionPick) => one === 'now' ? nowName?.name ?? 'Now' : `Revision ${one}`
  const [picked, setPicked] = useState(initial)
  const [highlight, setHighlight] = useState(true)
  const pane = useRef<HTMLDivElement>(null)
  const chosen = useRef<HTMLButtonElement>(null)
  const picks: RevisionPick[] = [...(now ? ['now' as const] : []), ...revisions.map(r => r.n)]
  const pick = picks.find(p => p === picked) ?? picks[0]
  const base = pick === undefined ? null : comparedWith(pick, revisions, approved)
  const wanted = [pick, highlight ? base : null].filter(n => typeof n === 'number')
  const { loaded, retry } = useRevisions(load, wanted)
  const content = pick === 'now' ? now : pick === undefined ? null : loaded.get(pick)
  const before = highlight && base !== null ? loaded.get(base) : null
  const waiting = content === undefined || (content !== 'failed' && before === undefined)
  const comparison = useMemo(() => content && content !== 'failed' && before !== undefined
    ? compareRevisions(before === 'failed' ? null : before, content) : null, [content, before])

  if (pick === undefined) {
    return (
      <HistoryDialog label={title} title={<b>{title}</b>} onClose={onClose}>
        <EmptyState title="No revisions yet" text="There is nothing saved to compare with." />
      </HistoryDialog>
    )
  }

  const compared = highlight && before !== 'failed'
  const total = comparison?.total ?? 0
  const tryAgain = () => {
    pane.current?.focus({ preventScroll: true })
    retry()
  }
  const failure = content === 'failed' ? 'This revision didn’t load.' : content && before === 'failed' ? `Revision ${base} didn’t load, so changes aren’t highlighted.` : null
  const says = comparison ? comparisonSentence({ pick, base, approved, highlight: compared, total, moved: comparison.moved }) : ''
  const rows = [
    ...(now ? [{ pick: 'now' as const, note: nowName?.note ?? (approved === null && revisions[0] ? `Edited since revision ${revisions[0].n}` : 'Not approved yet') }] : []),
    ...revisions.map(r => ({ pick: r.n, note: `${r.note}, ${dayText(Date.parse(r.at) || 0)}` })),
  ]
  const move = (step: number) => {
    const next = picks[picks.indexOf(pick) + step]
    if (next !== undefined) setPicked(next)
  }

  return (
    <HistoryDialog className="ws-vr" label={title} title={<b title={title}>{title}</b>} onClose={onClose} initialFocus={chosen}>
      <div className="ws-vh-body">
        <HistoryPane title={null} label={nameOf(pick)} total={total} moved={compared && comparison ? movedAt([comparison.title, ...comparison.body, ...comparison.criteria]) : undefined} shown={`${pick} ${highlight} ${waiting}`} highlight={highlight} setHighlight={setHighlight} pane={pane}
          head={<div className="ws-vh-top"><p className="ws-vh-says" aria-live="polite">{says}</p></div>}>
          {at => <>
            {failure && <Callout tone="error" role="alert" title={failure}><Button kind="secondary" size="sm" onClick={tryAgain}>Try again</Button></Callout>}
            {waiting && <Spinner key={pick} size="sm" delayed label={`Loading ${nameOf(pick).toLowerCase()}`} />}
            {!waiting && comparison && <RevisionText comparison={comparison} highlight={compared} at={at} />}
          </>}
        </HistoryPane>
        <HistoryRail label="Revisions" onMove={move}>
          {rows.map(row => (
            <HistoryRow key={row.pick} picked={row.pick === pick} chosen={chosen} onPick={() => setPicked(row.pick)}>
              <span className="ws-vh-when">
                <b>{nameOf(row.pick)}</b>
                {row.pick === approved && <><span className="sr-only">, </span><i>Approved</i></>}
              </span>
              <span className="ws-vh-note"><span className="sr-only">, </span>{row.note}</span>
            </HistoryRow>
          ))}
        </HistoryRail>
      </div>
    </HistoryDialog>
  )
}
