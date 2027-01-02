import { useMemo, useRef, useState, type RefObject } from 'react'
import type { Blueprint, Requirement, ReviewGap, WorkAttempt, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { confirmDialog, toast, useHotkey } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { gapsOf } from '../gaps.ts'
import { stageIs } from '../kit/stages.ts'
import { useGithub } from './useGithub.ts'
import { useHold } from '../attempts/hold.ts'
import type { NextBuild } from './nextBuild.ts'
import { forgetEvidence, useEvidence, type EvidenceControl } from '../tests/evidence.ts'
import { useReviewDraft, verdictsOf, type DraftChange, type ReviewDraft } from './draft.ts'
import { builtAgainSince, lastFinished, laterWords, stopWords } from './lastFinished.ts'
import { REVIEW_UNREACHABLE, usePress, type Press } from './press.ts'
import { factoryApi } from '../api.ts'
import { REMOVE_KEY, VERDICTS } from './words.ts'

type Earlier = { n: number; review: WorkReview }

export type ReviewState = {
  github: ReturnType<typeof useGithub>
  order: WorkOrder
  attempt: WorkAttempt
  latest: boolean
  newer: WorkAttempt | null
  later: string | null
  stop: string | null
  overtaken: boolean
  decided: WorkReview | null
  before: Earlier | null
  draft: ReviewDraft
  set: (change: DraftChange) => void
  judging: boolean
  reopen: (() => void) | null
  gaps: ReviewGap[]
  primary: 'accept' | 'request' | null
  unmet: number
  problem: string | null
  press: Press
  current: string | null
  setCurrent: (id: string | null) => void
  noting: string | null
  setNoting: (id: string | null) => void
  openGaps: ReviewGap[]
  setChangesShown: (whole: boolean | null) => void
  writing: boolean
  setWriting: (on: boolean) => void
  root: RefObject<HTMLDivElement | null>
  accept: () => void
  request: () => void
  close: () => void
  confirm: () => void
  sendOnly: () => void
  builds: boolean
  next: NextBuild | null
  changesOnly: boolean
  shots: EvidenceControl
}

export const UNFINISHED = 'Add your new text to the review first, or remove it.'
export const SHOTS_UPLOADING = 'Wait until the pictures are uploaded.'
export const SHOT_FAILED = 'Remove the picture that didn’t upload first.'

const ACCEPT_WITHOUT = { title: 'Accept without your new text?', body: 'The new text you wrote goes only with a request for changes. Accepting drops it.', confirm: 'Accept without it' }

const NONE: never[] = []

const NO_WAIT = { checking: false, late: '' }

export const useAttempts = (order: string | undefined): WorkAttempt[] => {
  const all = useStore(s => s.workAttempts) ?? NONE
  return useMemo(() => all.filter(item => item.order === order).toSorted((a, b) => a.n - b.n), [all, order])
}

export const useReviews = (order: string | undefined): WorkReview[] => {
  const all = useStore(s => s.workReviews) ?? NONE
  return useMemo(() => all.filter(item => item.order === order).toSorted((a, b) => a.n - b.n), [all, order])
}

export const useSpecs = (): { requirements: Requirement[]; blueprints: Blueprint[] } => {
  const requirements = useStore(s => s.requirements) ?? NONE
  const blueprints = useStore(s => s.blueprints) ?? NONE
  return useMemo(() => ({ requirements, blueprints }), [requirements, blueprints])
}

export function useReview(order: WorkOrder, attempt: WorkAttempt, attempts: readonly WorkAttempt[], accepted: () => void, versionsComplete: boolean, next: NextBuild | null = null): ReviewState {
  const reviews = useReviews(order.id)
  const [draft, set, clear] = useReviewDraft(attempt.id)
  const shotsKey = `review:${attempt.id}`
  const shots = useEvidence(shotsKey)
  const [sent, setSent] = useState<WorkReview | null>(null)
  const [again, setAgain] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [noting, setNoting] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const press = usePress(REVIEW_UNREACHABLE)
  const resultsAt = attempt.evidence?.again?.at ?? null
  const seen = useRef(resultsAt)

  const stored = reviews.find(item => item.id === attempt.review) ?? null
  const decided = sent && (!stored || sent.n > stored.n) ? sent : stored
  const { newer, mayReturn } = lastFinished(attempt, attempts)
  const overtaken = builtAgainSince(order, attempt, attempts)
  const latest = !newer
  const stop = stopWords(attempt, mayReturn)
  const delivery = useStore(s => s.workDeliveries?.find(one => one.id === order.latestDelivery)) ?? null
  const changesOnly = order.stage === 'delivered' && !!delivery?.pullRequest && delivery.pullRequest.state === 'open' && !delivery.pullRequest.lost && delivery.attempt === attempt.id
  const github = useGithub(attempt, changesOnly && draft.step === 'changes' ? delivery?.pullRequest : null)
  const can = latest && attempt.state === 'done' && (!stageIs(order.stage, 'reviewLocked') || changesOnly)
  const last = attempts.at(-1)
  const later = can && overtaken && last ? laterWords(attempt, last) : null
  const judging = can && (!decided || again)
  const verdicts = verdictsOf(attempt.criteria, draft)
  const [patchShown, setChangesShown] = useState<boolean | null>(null)
  const shown = versionsComplete && patchShown
  const changesShown = shown === true
  const gaps = gapsOf(attempt, verdicts, changesShown)
  const unmet = verdicts.filter(item => item.verdict !== 'met').length
  const primary = !gaps.length ? 'accept' : verdicts.some(item => item.verdict === 'unmet') ? 'request' : null
  const earlier = attempts.findLast(item => item.n < attempt.n && item.review)
  const earlierReview = reviews.find(item => item.id === earlier?.review)

  const change = (next: DraftChange) => {
    setProblem(null)
    press.clear()
    set(next)
  }

  const send = async (decision: WorkReview['decision'], build = false) => {
    if (decision === 'accepted' && draft.change && !(await confirmDialog({ ...ACCEPT_WITHOUT, body: [ACCEPT_WITHOUT.body, stop].filter(Boolean).join(' ') }))) return
    await sendNow(decision, build)
  }

  const sendNow = (decision: WorkReview['decision'], build: boolean) => {
    const choice = {
      decision,
      ...(decision === 'changes_requested' && github.pick && { github: github.pick }),
      ...(decision === 'changes_requested' && shots.ready.length && { pictures: shots.ready.map(file => file.fileId) }),
      note: decision === 'accepted' ? draft.acceptNote : draft.note,
      criteria: verdicts,
      ...(decision === 'changes_requested' && draft.change && { change: { ...draft.change, title: draft.change.title.trim() } }),
      ...(draft.lesson?.trim() && { lesson: draft.lesson.trim() }),
    }
    const unsaved = (review: WorkReview) => !!choice.github && review.githubCount !== choice.github.ids.length
    return press.press(choice, async requestId => {
      const review = await factoryApi().reviewAttempt(attempt.id, { requestId, after: decided?.id ?? null, checkedAt: draft.step ? seen.current : resultsAt, changesShown, acceptUnproved: decision === 'accepted' && gaps.length > 0, ...choice })
      return { review, stopped: build && next && !unsaved(review) ? await next.start(`${requestId}.build`) : null }
    }, ({ review, stopped }) => {
      if (unsaved(review)) {
        setProblem('The server didn’t save all the GitHub items. Update the server and request changes again before building.')
        return
      }
      setSent(review)
      setAgain(false)
      clear()
      if (decision === 'changes_requested') forgetEvidence(shotsKey)
      if (stopped) setProblem(`Your request is saved, and attempt ${order.attempts + 1} didn’t start. ${stopped}`)
      if (decision === 'changes_requested' && (!build || stopped)) return void toast(`Changes requested on attempt ${attempt.n}`)
      toast(build ? `Building attempt ${order.attempts + 1}` : `Attempt ${attempt.n} accepted`)
      accepted()
    }, code => { if (code === 'checks_changed') set({ step: null }) })
  }

  const accept = () => {
    if (changesOnly) return
    seen.current = resultsAt
    if (gaps.length || stop) change({ step: 'accept' })
    else void send('accepted')
  }
  const request = () => {
    seen.current = resultsAt
    change({ step: 'changes', ...(attempt.evidence?.redacted && !draft.note.trim() && { note: REMOVE_KEY }) })
  }
  const builds = !!next && !draft.change && !next.reason
  const { held, press: wait } = useHold(next?.page ?? '', next?.gate ?? NO_WAIT, () => void send('changes_requested', true), setProblem)
  const ask = (build: boolean) => {
    if (held) return
    if (draft.change?.unfinished) setProblem(UNFINISHED)
    else if (shots.uploading) setProblem(SHOTS_UPLOADING)
    else if (shots.failed) setProblem(SHOT_FAILED)
    else if (!draft.note.trim() && !unmet && !draft.change && !github.pick) setProblem(changesOnly ? 'Write a note or choose an item from GitHub.' : 'Say what should change, or mark a criterion not met.')
    else if (build && next?.gate.waits) wait()
    else void send('changes_requested', build)
  }
  const confirm = () => {
    if (!judging || press.busy) return
    if (draft.step === 'accept') void send('accepted')
    else if (draft.step === 'changes') ask(builds)
    else if (changesOnly || primary === 'request') request()
    else if (primary === 'accept') accept()
  }
  const reopen = () => {
    press.clear()
    seen.current = resultsAt
    if (decided) set({ verdicts: Object.fromEntries(decided.criteria.map(item => [item.id, item.verdict])), notes: Object.fromEntries(decided.criteria.flatMap(item => item.note ? [[item.id, item.note]] : [])), step: overtaken ? null : 'changes' })
    setAgain(true)
  }
  return {
    github, openGaps: shown === null && attempt.evidence ? gaps.filter(gap => gap.kind !== 'changes') : gaps,
    order, attempt, shots, latest, newer, later, stop, overtaken, decided, before: earlier && earlierReview ? { n: earlier.n, review: earlierReview } : null, draft, set: change, judging,
    reopen: can && decided && !again ? reopen : null, gaps, primary, unmet, problem: problem ?? press.problem, press: held ? { ...press, busy: true } : press, current, setCurrent, noting, setNoting, setChangesShown, writing, setWriting, root, accept, request, confirm, changesOnly, builds, next,
    sendOnly: () => { if (judging && !press.busy) ask(false) },
    close: () => {
      if (decided && !overtaken) setAgain(false)
      change({ step: null })
    },
  }
}

export function useReviewKeys(review: ReviewState, leave: () => void): void {
  const { attempt, root, current, setCurrent, judging, draft, set } = review
  const ids = attempt.criteria.map(item => item.id)
  const go = (by: number) => {
    const at = current ? ids.indexOf(current) : -1
    const id = ids[at < 0 ? 0 : Math.min(ids.length - 1, Math.max(0, at + by))]
    if (!id) return
    setCurrent(id)
    const row = root.current?.querySelector<HTMLElement>(`[data-criterion="${CSS.escape(id)}"]`)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
  useHotkey('j', () => go(1), { within: root })
  useHotkey('k', () => go(-1), { within: root })
  useHotkey(['1', '2', '3'], event => {
    const verdict = VERDICTS[Number(event.key) - 1]
    if (!current) go(0)
    else if (verdict) set({ verdicts: { ...draft.verdicts, [current]: verdict.id } })
  }, { within: root, enabled: judging })
  useHotkey('m', () => current ? review.setNoting(current) : go(0), { within: root, enabled: judging })
  useHotkey('mod+enter', review.confirm, { within: root, allowInInput: true, enabled: judging })
  useHotkey('escape', () => review.writing ? review.setWriting(false) : draft.step && judging ? review.close() : leave(), { within: root })
}
