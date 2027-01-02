import { useEffect, useMemo, useState } from 'react'
import type { AgentRun, WorkAttempt, WorkAttemptContent, WorkReview } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { answerKey } from './answers.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { loadProblem, refusalOf } from '../kit/refusal.ts'
import { isOnTheMove } from './move.ts'
import { stopBuild } from './runApi.ts'
import { runsOf } from './runs.ts'
import { useSend } from './useSend.ts'
import { isStarting } from './starting.ts'
import { whenThere } from '../../../lib/whenThere.ts'
import { reduced } from '../../../design-system/index.ts'

export const useReviewOf = (attempt: WorkAttempt | null | undefined): WorkReview | null => useStore(s => attempt?.review ? s.workReviews?.find(one => one.id === attempt.review) ?? null : null)

export function useRuns(attempt: WorkAttempt | null): AgentRun[] {
  const records = useStore(s => s.agentRuns)
  return useMemo(() => attempt ? runsOf(attempt, records) : [], [attempt, records])
}

export function useStarting(attempt: WorkAttempt | null): boolean {
  return useStore(s => !!attempt && isStarting(attempt, s.agentRuns, s.agentSessions.find(one => one.id === attempt.session)))
}

export function useStop(attempt: WorkAttempt | null, runs: readonly AgentRun[]): { stopping: boolean; stop: () => void } {
  const { busy, send } = useSend(`${attempt?.state}:${attempt?.moving?.state}`)
  const run = runs.at(-1)?.id ?? attempt?.run
  const stop = () => {
    if (run) send(`stop:${run}`, () => stopBuild(run), error => toast(refusalOf(error), { tone: 'error' }))
  }
  return { stopping: busy || (attempt?.state === 'stopping' && !isOnTheMove(attempt)), stop }
}

export { answerKey, dropAnswer } from './answers.ts'

const unsentIn = (drafts: Partial<Record<string, string>> | undefined, attempt: Pick<WorkAttempt, 'id' | 'state'> | null): string => attempt?.state === 'stopped' ? drafts?.[answerKey(attempt.id)]?.trim() ?? '' : ''

export const unsentAnswer = (attempt: WorkAttempt | null): string => unsentIn(getState().composerDrafts, attempt)

export const useUnsentAnswer = (attempt: WorkAttempt | null): string => useStore(s => unsentIn(s.composerDrafts, attempt))

export const answerBoxId = (attempt: string): string => `fac-answer-${attempt}`

export const buildId = (order: string, n: number): string => `fac-build-${order}-${n}`

const ROOM_UNDER = 220

export function showBuild(order: string, n: number): void {
  whenThere(`#${CSS.escape(buildId(order, n))}`, found => {
    const card = found.closest('article') ?? found
    const { top } = card.getBoundingClientRect()
    if (top >= 0 && top < innerHeight - ROOM_UNDER) return
    card.scrollIntoView({ block: 'start', behavior: reduced() ? 'instant' : 'smooth' })
  })
}

export function focusAnswer(attempt: string): void {
  const box = document.getElementById(answerBoxId(attempt))
  box?.scrollIntoView({ block: 'center' })
  box?.querySelector('textarea')?.focus({ preventScroll: true })
}

const contents = new Map<string, WorkAttemptContent>()

export type Content = { state: 'loading' } | { state: 'ready'; content: WorkAttemptContent } | { state: 'failed'; error: string; retry: () => void }

export function useContent(attempt: string): Content {
  const [tries, setTries] = useState(0)
  const [answer, setAnswer] = useState<{ attempt: string; content: WorkAttemptContent | null; error: string } | null>(null)
  const held = answer?.attempt === attempt ? answer : null
  const content = contents.get(attempt) ?? held?.content
  useEffect(() => {
    if (contents.has(attempt)) return
    let here = true
    factoryApi().attempt(attempt).then(found => {
      contents.set(attempt, found)
      if (here) setAnswer({ attempt, content: found, error: '' })
    }, (error: unknown) => { if (here) setAnswer({ attempt, content: null, error: loadProblem(error) }) })
    return () => { here = false }
  }, [attempt, tries])
  if (content) return { state: 'ready', content }
  if (!held) return { state: 'loading' }
  return { state: 'failed', error: held.error, retry: () => {
    setAnswer(null)
    setTries(n => n + 1)
  } }
}
