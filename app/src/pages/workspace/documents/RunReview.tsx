import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Block, Doc, DocumentVersion } from '../../../../../shared/index.ts'
import { Button, Spinner, Tooltip, confirmDialog, reduced, toast, useHotkey } from '../../../design-system/index.ts'
import { same, saveDocument } from '../../../lib/remote/index.ts'
import { getState, update, useStore } from '../../../lib/store.ts'
import { cutText } from '../../../lib/cutText.ts'
import { localHeader, saveLocalDocument } from './DeckDoc.tsx'
import { restoreLocalBody } from './DocHistory.tsx'
import { ChangeSteps } from './HistoryParts.tsx'
import { restoreVersion, saveVersion } from './deckModel.ts'
import { blockText, hasMoved } from './docDiff.ts'
import { titleOnRestore } from './historyRows.ts'
import { keptHere, type AnySlide, type ShownDoc } from './anySlide.ts'
import { insertedSpans, reviewSteps } from './runChanges.ts'
import { diffTables } from './tableChange.ts'
import { markReviewed, useRunChanges } from './runReview.ts'
import { restoreServerVersion, waitForRestoreSave } from './serverVersions.ts'
import { adoptKept, localDocumentHeader, refusalText } from './versionHistory.ts'
import './RunReview.css'

type Changes = ReturnType<typeof useRunChanges>

type Entries = NonNullable<Changes['entries']>

type Step = ReturnType<typeof reviewSteps<Entries[number]>>[number]

type ChangedBlockStep = Extract<Step, { entry: { parts: unknown } }>

type WordPart = Parameters<typeof insertedSpans>[0][number]

type Place = { top: number; left: number; height?: number }

type Recorded = Pick<DocumentVersion, 'reason'> & Partial<Pick<DocumentVersion, 'restoredFrom'>>

const LABEL = 'Review changes'
const HIGHLIGHT = 'ws-review-ins'

async function restoreBefore(doc: ShownDoc, changes: Changes, me: string, signal: AbortSignal) {
  const version = changes.span!.before!
  const n = version.n
  if (!keptHere(doc)) {
    await restoreServerVersion(doc, version, { keepTitle: true, signal })
    return
  }
  if (changes.kind === 'deck') {
    if (!restoreVersion(doc.id, n, doc.title)) throw new Error(`Version ${n} isn’t saved on this device.`)
    return
  }
  restoreLocalBody(doc, changes.beforeContent as Block[], me)
}

const fresh = (id: string) => getState().documents.find(d => d.id === id)

function recordLocal(id: string, n: number, change: Recorded) {
  update(s => {
    const mine = (s.documentVersions ?? []).filter(v => v.document === id)
    if (!mine.length || mine.some(v => v.n === n)) return {}
    const top = mine.reduce((a, b) => (a.n > b.n ? a : b))
    const { why, ...base } = top
    return { documentVersions: [...s.documentVersions!, { ...base, id: `ver_${id}_${n}`, n, rev: n, at: new Date().toISOString(), by: s.session.me, title: s.documents.find(d => d.id === id)?.title ?? base.title, run: null, applied: true, restoredFrom: null, ...change }] }
  })
}

async function saveCurrent(doc: ShownDoc, deck: boolean) {
  if (!keptHere(doc)) return saveDocument(doc.id, { newVersion: true })
  const n = deck ? saveVersion(doc.id, 'Saved by you') : saveLocalDocument(fresh(doc.id)!)
  recordLocal(doc.id, n, { reason: 'saved' })
  return { status: 'saved', version: { n } }
}

async function restoreKept(doc: ShownDoc, version: DocumentVersion, content: Changes['afterContent'], deck: boolean, me: string, title: string, signal: AbortSignal) {
  const { n } = version
  if (!keptHere(doc)) {
    await restoreServerVersion(doc, version, { signal })
    return
  }
  if (deck) {
    if (!restoreVersion(doc.id, n, title)) throw new Error(`Version ${n} isn’t saved on this device.`)
  } else restoreLocalBody(fresh(doc.id)!, content as Block[], me, n, title)
  const now = fresh(doc.id)!
  recordLocal(doc.id, deck ? now.versions![0]!.n : now.revisions![0]!.n, { reason: 'restore', restoredFrom: n })
}

const selector = (deck: boolean, id: string) => (deck ? `[data-slide="${CSS.escape(id)}"]` : `[data-block="${CSS.escape(id)}"]`)

function markOf(col: Element, deck: boolean, id: string) {
  const el = col.querySelector(selector(deck, id))
  return el && (el.closest('[data-changed]') ?? el)
}

function placeOf(col: Element, deck: boolean, step: Step): Place | null {
  const base = col.getBoundingClientRect()
  if (step.kind === 'removed') {
    const anchor = step.anchor && markOf(col, deck, step.anchor.id)
    const host = anchor ?? col.querySelector(deck ? '.dr' : '.ws-editor')
    if (!host) return null
    const r = host.getBoundingClientRect()
    const gap = deck ? 0 : 4
    return { top: (step.anchor?.edge === 'end' ? r.bottom + gap : r.top - gap) - base.top, left: r.left - base.left }
  }
  const el = markOf(col, deck, step.id)
  if (!el) return null
  const r = el.getBoundingClientRect()
  const line = getComputedStyle(el, deck ? '::before' : '::after')
  const top = parseFloat(line.top) || 0
  const height = parseFloat(line.height) || r.height - top
  return { top: r.top - base.top + top, left: r.left - base.left, height }
}

function wholeRange(el: Element) {
  const range = new Range()
  range.selectNodeContents(el)
  return range
}

function insertedRanges(el: Element, parts: WordPart[]) {
  const nodes: Text[] = []
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n as Text)
  const at = (offset: number): [Text, number] | null => {
    for (const node of nodes) {
      if (offset <= node.length) return [node, offset]
      offset -= node.length
    }
    return null
  }
  return insertedSpans(parts).flatMap(([from, to]) => {
    const start = at(from), end = at(to)
    if (!start || !end) return []
    const range = new Range()
    range.setStart(...start)
    range.setEnd(...end)
    return [range]
  })
}

function cellRanges(table: HTMLTableElement, { block, was }: ChangedBlockStep['entry']) {
  if (block.type !== 'table' || !was) return []
  return diffTables(was.rows, block.rows).flat().flatMap(({ kind, row, column, text, parts }) => {
    const el = kind === 'added' || kind === 'changed' ? table.rows[row]?.cells[column] : null
    if (!text || el?.textContent !== text) return []
    return kind === 'added' ? [wholeRange(el)] : insertedRanges(el, parts)
  })
}

const stepMoved = (step: Step | undefined) => !!step?.entry && hasMoved(step.entry)

const goneText = (items: (AnySlide | Block)[]) => {
  const text = items.map(item => ((item as Partial<AnySlide>).title ?? blockText(item as Block)).trim()).filter(Boolean).join(' ')
  const short = cutText(text, 140)
  return items.length === 1 ? `Removed: ${short}` : `Removed ${items.length} ${(items[0]! as Partial<AnySlide>).title !== undefined ? 'slides' : 'blocks'}: ${short}`
}

type ReviewLayerProps = { col: RefObject<HTMLElement | null>; deck: boolean; steps: Step[]; at: number; onGo: (i: number) => void }

function ReviewLayer({ col, deck, steps, at, onGo }: ReviewLayerProps) {
  const [places, setPlaces] = useState<(Place | null)[]>([])
  useLayoutEffect(() => {
    const el = col.current
    if (!el) return
    const measure = () => setPlaces(steps.map(step => placeOf(el, deck, step)))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [col, deck, steps])
  return (
    <div className="ws-review-layer">
      {steps.map((step, i) => {
        const place = places[i]
        if (!place) return null
        if (step.kind === 'removed') {
          return (
            <Tooltip key={'gone' + i} label={goneText(step.items)} side="right">
              <Button kind="ghost" size="sm" className="ws-review-gone" data-step={i} data-active={i === at || undefined}
                style={{ top: place.top, left: place.left }} aria-label={goneText(step.items)} onClick={() => onGo(i)} />
            </Tooltip>
          )
        }
        return i === at && <span key="active" className="ws-review-active" data-step={i} style={{ top: place.top, left: place.left, height: place.height }} />
      })}
    </div>
  )
}

const scroller = (el: Element | null | undefined) => el?.closest('.ds-body, .panel-body')
const ROOM = 16

export function bringIntoView(target: Element, bar: Element | null = null) {
  const box = scroller(target)
  if (!box) return
  const view = box.getBoundingClientRect()
  const r = target.getBoundingClientRect()
  const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || ROOM
  const fade = parseFloat(getComputedStyle(box).getPropertyValue('--scroll-fade-end')) || 0
  const floor = Math.min((bar ? bar.getBoundingClientRect().top : view.bottom) - ROOM, view.bottom - fade)
  const shift = r.top < view.top + margin || r.bottom > floor ? r.top - view.top - margin : 0
  if (shift) box.scrollBy({ top: shift, behavior: reduced() ? 'instant' : 'smooth' })
}

function targetOf(root: Element | null, deck: boolean, steps: Step[], i: number) {
  const step = steps[i]
  if (!root || !step) return null
  if (step.kind !== 'removed') return markOf(root, deck, step.id)
  return root.querySelector(`.ws-review-gone[data-step="${i}"]`) ?? (step.anchor && markOf(root, deck, step.anchor.id))
}

type Props = {
  doc: ShownDoc | null | undefined
  reviewing: { n: number | null } | null | undefined
  readOnly?: boolean | undefined
  col: RefObject<HTMLElement | null>
  onClose: (refocus: boolean) => void
}

export function useRunReview({ doc, reviewing, readOnly, col, onClose }: Props) {
  const changes = useRunChanges(reviewing ? doc : undefined, reviewing?.n ?? null)
  const me = useStore(s => s.session.me)
  const deck = changes.kind === 'deck'
  const dock = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(-1)
  const [restoring, setRestoring] = useState(false)
  const restoringWork = useRef<AbortController | null>(null)
  const { span, entries, failed } = changes
  const kept = !!span?.kept
  const content = kept ? changes.afterContent : deck ? doc?.slides : doc?.body
  const steps = useMemo(() => (entries ? reviewSteps(entries, new Set((content ?? []).map(item => item.id))) : []), [entries, content])
  const marked = useMemo(() => new Set(steps.filter(step => step.kind !== 'removed').map(step => step.id)), [steps])
  const ready = !!reviewing && !!entries

  useHotkey('escape', () => onClose(true), { enabled: !!reviewing, within: dock })
  useLayoutEffect(() => {
    if (!reviewing) return
    setRestoring(false)
    setAt(-1)
    dock.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    return () => restoringWork.current?.abort()
  }, [reviewing, doc?.id])
  useLayoutEffect(() => {
    if (!ready || at >= 0 || !steps.length || !col.current) return
    setAt(0)
    const target = targetOf(col.current, deck, steps, 0)
    if (target) bringIntoView(target, dock.current)
  }, [ready, steps]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const root = col.current
    if (!ready || deck || !root || typeof Highlight === 'undefined' || !CSS.highlights) return
    const ranges = steps.flatMap(step => {
      if (step.kind === 'removed') return []
      const el = root.querySelector(selector(false, step.id))
      const table = el?.querySelector('table')
      if (table) return step.kind === 'changed' ? cellRanges(table, (step as ChangedBlockStep).entry) : []
      if (!el?.textContent) return []
      if (step.kind === 'added') return [wholeRange(el)]
      if (step.kind !== 'changed') return []
      const { block, parts } = (step as ChangedBlockStep).entry
      return el.textContent === blockText(block) ? insertedRanges(el, parts) : []
    })
    CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges))
    return () => { CSS.highlights.delete(HIGHLIGHT) }
  }, [ready, deck, steps, col])

  if (!reviewing) return { active: false, marked: undefined, editing: () => {} }

  const finish = () => {
    if (span && !span.kept) markReviewed(doc!.id, span.after.n)
  }
  const done = () => {
    finish()
    onClose(true)
  }
  const go = (i: number) => {
    setAt(i)
    const target = targetOf(col.current, deck, steps, i)
    if (target) bringIntoView(target, dock.current)
  }
  const restore = async () => {
    const work = new AbortController()
    restoringWork.current = work
    setRestoring(true)
    try {
      await restoreBefore(doc!, changes, me, work.signal)
      if (work.signal.aborted) return
      finish()
      toast(`Restored version ${span!.before!.n}`)
      onClose(true)
    } catch (error) {
      if (work.signal.aborted) return
      toast(refusalText(error, 'restore'), { tone: 'error' })
      setRestoring(false)
    }
  }
  const current = deck ? doc?.slides : doc?.body
  const local = keptHere(doc)
  const saved = local && kept && doc ? (deck ? localHeader(fresh(doc.id)!) : localDocumentHeader(doc)) : null
  const edited = kept && (local ? !!saved?.edited : !!changes.beforeContent && !same(current ?? [], changes.beforeContent))
  const keptAs = local ? saved?.n : span?.before?.n
  const next = local ? ((deck ? doc?.versions?.[0]?.n : doc?.revisions?.[0]?.n) ?? 0) + 1 : changes.next
  const canUse = !readOnly && kept && ready && steps.length > 0
  const use = () => {
    if (!canUse) return
    const n = span!.after.n
    const content = changes.afterContent
    const currentTitle = doc!.title
    const versions = deck ? doc!.versions : doc!.revisions
    const version = local ? versions?.find(v => v.n === n && v.title) ?? span!.after : span!.after
    const title = titleOnRestore(version, currentTitle)
    const preserved = edited ? `The current text is saved as version ${next} first, so you can go back to it.` : `The current text stays in version history as version ${keptAs}.`
    const work = new AbortController()
    restoringWork.current = work
    confirmDialog({
      title: `Replace the current text with Legan’s version ${n}?`,
      body: title === currentTitle ? preserved : `${preserved} Restoring this version changes the title to “${title}”.`,
      confirm: 'Use Legan’s version',
      onConfirm: async () => {
        try {
          await adoptKept({
            edited,
            save: () => waitForRestoreSave(() => saveCurrent(doc!, deck), work.signal),
            restore: () => restoreKept(doc!, span!.after, content, deck, me, title, work.signal),
          })
        } catch (error) {
          if (work.signal.aborted) return
          throw error
        }
        if (work.signal.aborted) return
        finish()
        toast(`Legan’s version ${n} is now the current text`)
        onClose(true)
      },
    })
  }
  const canRestore = !readOnly && !!span?.current && !!span.before && !!entries
  const doneButton = <Button kind="primary" size="sm" onClick={done}>Done</Button>
  const state = !span || changes.created ? <span className="ws-review-state">There are no changes to review.</span>
    : failed ? <><span className="ws-review-state">Couldn’t load the changes</span><Button size="sm" onClick={failed.retry}>Try again</Button></>
      : !entries ? <Spinner size="sm" delayed label="Loading the changes" />
        : !steps.length ? <span className="ws-review-state">{kept ? `Legan’s version ${span.after.n} matches the current text.` : 'There are no changes to review.'}</span> : null
  return {
    active: true,
    marked,
    editing: () => {
      finish()
      onClose(false)
    },
    lead: span?.before && !(kept && entries && !steps.length) && <p className="ws-review-lead"><span className="ds-changes-mark" aria-hidden="true" /><span className="ws-review-lead-text"><span className="ws-review-lead-wide">{kept ? `How Legan’s version ${span.after.n} differs from the current text` : `What Legan changed since version ${span.before.n}`}</span><span className="ws-review-lead-narrow">{kept ? `How Legan’s version ${span.after.n} differs` : `Changed since version ${span.before.n}`}</span></span></p>,
    kept,
    pictureVersion: span?.kept && ready && !local && doc ? { documentId: doc.id, version: span.after.n } : undefined,
    shows: kept && ready ? changes.afterContent : null,
    use: canUse ? use : null,
    layer: ready && <ReviewLayer col={col} deck={deck} steps={steps} at={at} onGo={go} />,
    dock: (
      <div className="ws-review-dock">
        <div className="ws-vh-bar" role="toolbar" aria-label={LABEL} ref={dock}>
          {state ?? <>
            <ChangeSteps total={steps.length} at={Math.max(at, 0)} moved={stepMoved(steps[Math.max(at, 0)])} onGo={go} />
            <i />
            {canUse && <Button size="sm" aria-label="Use Legan’s version" onClick={use}><span>Use<span className="ws-review-use-more"> Legan’s version</span></span></Button>}
            {canRestore && <Button size="sm" disabled={restoring} aria-label="Restore previous version" onClick={restore}><span>Restore<span className="ws-review-restore-more"> previous version</span></span></Button>}
          </>}
          {doneButton}
        </div>
      </div>
    ),
  }
}
