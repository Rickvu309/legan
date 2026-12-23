import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { reduced, toast } from '../../../../design-system/index.ts'
import { ApiError, newRequestId } from '../../../../lib/remote/index.ts'
import type { DecideResult } from '../../../../../../shared/index.ts'
import { getState, subscribe } from '../../../../lib/store.ts'
import { recordPath } from '../../kit/kinds.ts'
import { recordSaved, useRecords } from '../../kit/useEdits.ts'
import { decide, undo as reopen, useOpenCounts, type OpenChange } from '../../suggest/index.ts'
import type { DocContent, DocKind } from '../../kit/spec.ts'
import { treeOrder } from '../tree/place.ts'
import { useSpecs } from '../tree/useSpecs.ts'
import { asksFor, nextWaiting, placeIn, readOut, saidFor, stepTo, type Decision, type Place } from './steps.ts'

type ReviewInput = {
  kind: DocKind
  id: string
  recordKey: string
  value: DocContent
  changes: readonly OpenChange[]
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

const stillOpen = (ids: ReadonlySet<string>): boolean => (getState().factorySuggestions ?? []).some(({ changes }) => changes.some(change => change.state === 'open' && ids.has(change.id)))

function settled(ids: ReadonlySet<string>, open = false): Promise<void> {
  if (!ids.size || stillOpen(ids) === open) return new Promise(resolve => setTimeout(resolve))
  return new Promise(resolve => {
    const done = () => {
      off()
      clearTimeout(timer)
      setTimeout(resolve)
    }
    const off = subscribe(() => { if (stillOpen(ids) === open) done() })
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

export function useReview({ kind, id, recordKey, value, changes }: ReviewInput): Review {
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

  const undo = async (results: readonly DecideResult[], words: string) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      await recordSaved(COLLECTION[kind], id)
      await reopen(results)
      const changes = results.flatMap(one => one.change ?? [])
      await settled(new Set(changes), true)
      toast(words, { replaceKey: 'review' })
      if (!here.current || latest.current.id !== id) return
      setSaid(words)
      const at = latest.current.fitting.findIndex(one => changes.includes(one.change.id))
      const first = latest.current.fitting[at]?.change.id ?? null
      setLast({ id: first, at: Math.max(at, 0), of: id })
      setJump({ id: first, focus: null })
    } catch (error) {
      toast(errorWords(error), { tone: 'error', replaceKey: 'review', ...(error instanceof ApiError && error.network && { action: 'Try again', onAction: () => void undo(results, words) }) })
    } finally {
      working.current = false
      if (here.current) setBusy(false)
    }
  }

  const run = async (decision: Decision, asked: readonly OpenChange[]) => {
    if (working.current || !asked.length) return
    working.current = true
    setBusy(true)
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
      const words = answer.done > 1 ? `${answer.words} in ${recordKey}` : answer.words
      if (answer.done) toast(words, { action: 'Undo', onAction: () => void undo(results, answer.done === 1 ? 'The suggestion is open again' : `${answer.done} suggestions are open again`), replaceKey: 'review' })
      else toast(words, { tone: 'error', replaceKey: 'review' })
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
      await run(decision, fitting)
    },
  }
}
