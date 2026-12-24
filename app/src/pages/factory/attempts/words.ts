import type { WorkAnswer, WorkAttempt, WorkOrderStage, WorkReview } from '../../../../../shared/index.ts'
import { checkRows, filesOf } from './checks.ts'
import { NOT_OPEN } from '../target/notOpen.ts'
import { reasonOf } from './failures.ts'

type State = { words: string; stage: WorkOrderStage }

const STATES: Record<Exclude<WorkAttempt['state'], 'done'>, State> = {
  queued: { words: 'Waiting for a computer', stage: 'queued' },
  running: { words: 'Building', stage: 'running' },
  stopping: { words: 'Stopping', stage: 'running' },
  waiting_input: { words: 'Needs your input', stage: 'needs_input' },
  failed: { words: 'Build failed', stage: 'failed' },
  lost: { words: 'Lost contact', stage: 'failed' },
  stopped: { words: 'Stopped', stage: 'failed' },
}

const REVIEWED: Record<WorkReview['decision'], State> = {
  changes_requested: { words: 'Changes requested', stage: 'changes_requested' },
  accepted: { words: 'Accepted', stage: 'accepted' },
}

export function stateOf({ state }: Pick<WorkAttempt, 'state'>, review: Pick<WorkReview, 'decision'> | null): State {
  if (state !== 'done') return STATES[state]
  return review ? REVIEWED[review.decision] : { words: 'Ready for review', stage: 'review' }
}

const NOT_PASSED = { failed: 'failed', timed_out: 'timed out', not_run: 'not run' }

export function gist(attempt: WorkAttempt): string {
  if (attempt.state === 'lost') return ''
  if (attempt.state === 'failed') {
    const reason = reasonOf(attempt)
    return reason && (/[!?…]$/.test(reason) ? reason : `${reason}.`)
  }
  if (attempt.state === 'stopped' && attempt.reason === 'factory_off') return 'The software factory was turned off.'
  if (attempt.state === 'stopped' && attempt.reason === 'build_not_open') return NOT_OPEN
  if (!attempt.evidence) return ''
  const checks = checkRows(attempt)
  const open = checks.flatMap(({ name, status }) => status === 'passed' ? [] : [`${name} ${NOT_PASSED[status]}`])
  const shown = open.length > 2 ? [`${open.length} of ${checks.length} checks didn’t pass`] : open
  const said = [filesOf(attempt.evidence)?.words ?? 'No files changed', ...shown].join(', ')
  return `${said}.`
}

type Verdicts = Pick<WorkReview, 'note' | 'criteria'>

export function buildNote(n: number, latest: Pick<WorkAttempt, 'n'> | null, computer: string, review: Verdicts | null): string {
  if (!latest) return `Starts attempt ${n} on ${computer}.`
  const unmet = review?.criteria.filter(one => one.verdict === 'unmet').length ?? 0
  const gets = [...(review?.note.trim() ? ['your note'] : []), ...(unmet ? [unmet === 1 ? 'the criterion you marked not met' : `the ${unmet} criteria you marked not met`] : [])]
  return gets.length ? `The agent gets ${gets.join(' and ')}.` : `Starts attempt ${n}. Attempt ${latest.n} stays here.`
}

const LEFT_OUT = /^\[…\]\s*/

export function writtenAbove({ question, above }: Pick<WorkAnswer, 'question' | 'above'>): { text: string; startsLater: boolean } | null {
  if (!question || !above?.trim()) return null
  const text = above.replace(LEFT_OUT, '').trim()
  return text ? { text, startsLater: LEFT_OUT.test(above) } : null
}
