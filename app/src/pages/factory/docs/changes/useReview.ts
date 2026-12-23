import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { confirmDialog, reduced, toast } from '../../../../design-system/index.ts'
import { ApiError, newRequestId, same } from '../../../../lib/remote/index.ts'
import { getState, subscribe } from '../../../../lib/store.ts'
import { recordPath } from '../../kit/kinds.ts'
import { useRecords } from '../../kit/useEdits.ts'
import { decide, useOpenCounts, type OpenChange } from '../../suggest/index.ts'
import type { DocContent, DocKind } from '../content.ts'
import { treeOrder } from '../tree/place.ts'
import { useSpecs } from '../tree/useSpecs.ts'
import { asksFor, counted, nextWaiting, partsOf, placeIn, readOut, saidFor, stepTo, written, type Decision, type Place } from './steps.ts'

type ReviewInput = {
  kind: DocKind
  id: string
  recordKey: string
  value: DocContent
  changes: readonly OpenChange[]
  edits: { edit(fields: Partial<DocContent>): void }
}

export type NextDocument = { path: string; title: string; count: number }

export type Review = {
  recordKey: string
  fitting: readonly OpenChange[]
  stale: readonly OpenChange[]
  at: number
  active: OpenChange | null
  next: NextDocument | null
  busy: boolean
  said: string
  go: (step: number) => void
  pick: (changeId: string) => void
  decideOne: (decision: Decision, changeId?: string) => Promise<void>
  decideAll: (decision: Decision) => Promise<void>
}

const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints' } as const
const UNREACHED = 'Legan can’t be reached. Nothing is lost.'
const ARRIVES_WITHIN_MS = 4000

const errorWords = (error: unknown): string => error instanceof ApiError && !error.network && error.message ? error.message : UNREACHED

const savedContent = (kind: DocKind, id: string): DocContent | null => {
  const record = getState()[COLLECTION[kind]]?.find(one => one.id === id)
  return record ? { title: record.title, body: record.body, criteria: 'criteria' in record ? record.criteria : [] } : null
}

const stillOpen = (ids: ReadonlySet<string>): boolean => (getState().factorySuggestions ?? []).some(({ changes }) => changes.some(change => change.state === 'open' && ids.has(change.id)))

function settled(ids: ReadonlySet<string>): Promise<void> {
  if (!ids.size || !stillOpen(ids)) return new Promise(resolve => setTimeout(resolve))
  return new Promise(resolve => {
    const done = () => {
      off()
      clearTimeout(timer)
      setTimeout(resolve)
    }
    const off = subscribe(() => { if (!stillOpen(ids)) done() })
    const timer = setTimeout(done, ARRIVES_WITHIN_MS)
  })
}

function bringIntoView(el: HTMLElement): void {
  const view = el.closest('.doc-scroll')?.getBoundingClientRect()
  const { top, bottom } = el.getBoundingClientRect()
  const room = { above: 24, below: 88 }
  if (view && top >= view.top + room.above && bottom <= view.bottom - room.below) return
  const tall = view && bottom - top > view.height - room.above - room.below
  el.scrollIntoView({ block: tall ? 'start' : 'center', behavior: reduced() ? 'instant' : 'smooth' })
}

function useNextDocument(kind: DocKind, id: string): NextDocument | null {
  const project = useRecords(COLLECTION[kind]).find(one => one.id === id)?.project ?? ''
  const counts = useOpenCounts(project)
  const requirements = useSpecs('requirement', project), blueprints = useSpecs('blueprint', project)
  return useMemo(() => {
    const listed = { requirement: requirements, blueprint: blueprints }
    const inOrder = (one: DocKind) => treeOrder(listed[one].sections).flatMap(found => listed[one].records.filter(record => record.id === found).map(({ id: record, key, title }) => ({ id: record, key, title, kind: one })))
    const other = kind === 'requirement' ? 'blueprint' : 'requirement'
    const found = nextWaiting(inOrder(kind), id, counts) ?? nextWaiting(inOrder(other), id, counts)
    return found && { path: `${recordPath(found.kind, found.key)}?review=1`, title: found.title || found.key, count: counts.get(found.id) ?? 0 }
  }, [kind, id, counts, requirements, blueprints])
}

export function useReview({ kind, id, recordKey, value, changes, edits }: ReviewInput): Review {
  const fitting = useMemo(() => changes.filter(one => one.fit === 'fits'), [changes])
  const stale = useMemo(() => changes.filter(one => one.fit === 'stale'), [changes])
  const [last, setLast] = useState<Place & { of: string }>({ of: id, id: null, at: 0 })
  const place = placeIn(fitting.map(one => one.change.id), last.of === id ? last : { id: null, at: 0 })
  if (place.id !== last.id || place.at !== last.at || last.of !== id) setLast({ ...place, of: id })
  const active = fitting[place.at] ?? null
  const next = useNextDocument(kind, id)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [jump, setJump] = useState<{ id: string | null; focus: string | null } | null>(null)
  const working = useRef(false)
  const requests = useRef(new Map<string, string>())
  const here = useRef(true)
  const latest = useRef({ id, value, fitting, stale })
  useLayoutEffect(() => { latest.current = { id, value, fitting, stale } })
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])

  useEffect(() => {
    if (!jump) return
    const root = document.querySelector<HTMLElement>('.doc-review')
    const block = jump.id === null ? null : root?.querySelector<HTMLElement>(`[data-change="${CSS.escape(jump.id)}"]`)
    if (block) bringIntoView(block)
    const wanted = jump.focus && ((block ?? root)?.querySelector<HTMLElement>(`[data-act="${jump.focus}"]`) ?? document.querySelector<HTMLElement>('.doc-dock [data-act=next]') ?? root)
    if (wanted && !document.activeElement?.closest('[data-act]')) wanted.focus({ preventScroll: true })
  }, [jump])

  const show = (to: Place, scroll = true) => {
    setLast({ ...to, of: id })
    const change = fitting.find(one => one.change.id === to.id)?.change
    if (change) setSaid(readOut(change, to.at, fitting.length))
    if (scroll) setJump({ id: to.id, focus: null })
  }

  const undo = (before: DocContent, after: DocContent, count: number) => {
    const parts = written(before, after, same)
    const now = latest.current.id === id && here.current ? latest.current.value : savedContent(kind, id)
    if (!now || written(after, now, same).some(part => parts.includes(part))) return void toast('The text changed since, so it’s kept', { tone: 'error', replaceKey: 'review' })
    edits.edit(partsOf(before, parts))
    toast('Text put back', { replaceKey: 'review' })
  }

  const run = async (decision: Decision, asked: readonly OpenChange[]) => {
    if (working.current || !asked.length) return
    working.current = true
    setBusy(true)
    const before = latest.current.value
    const act = document.activeElement?.closest<HTMLElement>('[data-act]')?.dataset['act'] ?? null
    const asks = asksFor(asked)
    const press = decision + JSON.stringify(asks)
    const request = requests.current.get(press) ?? newRequestId()
    requests.current.set(press, request)
    try {
      const results = await decide(decision, asks, request)
      requests.current.delete(press)
      const answer = saidFor(decision, results)
      await settled(new Set(results.flatMap(one => (one.outcome === 'accepted' || one.outcome === 'rejected') && one.change ? [one.change] : [])))
      const after = savedContent(kind, id)
      const undoable = decision === 'accept' && answer.done > 0 && after && written(before, after, same).length > 0
      const words = answer.done > 1 ? `${answer.words} in ${recordKey}` : answer.words
      if (undoable) toast(words, { action: 'Undo', onAction: () => undo(before, after, answer.done), replaceKey: 'review' })
      else if (answer.failed) toast(words, { tone: 'error', replaceKey: 'review' })
      else if (decision === 'accept' || asked.length > 1) toast(words, { replaceKey: 'review' })
      if (!here.current || latest.current.id !== id) return
      const { fitting: left } = latest.current
      const { id: to, at } = placeIn(left.map(one => one.change.id), place)
      const change = left.find(one => one.change.id === to)?.change
      const heard = decision === 'reject' && asked.length === 1 && !answer.failed ? `${answer.words}. ` : ''
      setSaid(heard + (change ? readOut(change, at, left.length) : 'No suggestions left.'))
      if (answer.done) setJump({ id: act === 'stale' ? null : to, focus: act })
    } catch (error) {
      if (!(error instanceof ApiError && error.network)) requests.current.delete(press)
      toast(errorWords(error), { tone: 'error', replaceKey: 'review' })
    } finally {
      working.current = false
      if (here.current) setBusy(false)
    }
  }

  return {
    recordKey, fitting, stale, at: place.at, active, next, busy, said,
    go: step => show(stepTo(fitting.map(one => one.change.id), place.at, step)),
    pick: changeId => {
      const at = fitting.findIndex(one => one.change.id === changeId)
      if (at >= 0) show({ id: changeId, at })
    },
    decideOne: (decision, changeId = active?.change.id) => run(decision, [...fitting, ...stale].filter(one => one.change.id === changeId)),
    decideAll: async decision => {
      const asked = fitting
      if (working.current || !asked.length) return
      if (decision === 'reject' && !await confirmDialog({
        title: asked.length === 1 ? 'Reject this change?' : `Reject all ${asked.length} changes?`,
        body: `${recordKey} stays as it is. The ${asked.length === 1 ? 'suggestion is' : 'suggestions are'} gone for good.`,
        confirm: `Reject ${counted(asked.length, 'change')}`, danger: true,
      })) return
      await run(decision, asked)
    },
  }
}
