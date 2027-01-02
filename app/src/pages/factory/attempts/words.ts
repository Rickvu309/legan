import { stopWords } from '../../../lib/presentation.ts'
import type { WorkAttempt, WorkOrderStage, WorkReview } from '../../../../../shared/index.ts'
import { checkLook } from '../review/words.ts'
import { checkRows, filesOf } from './checks.ts'
import { NOT_OPEN } from '../target/notOpen.ts'
import { sentBack } from '../review/words.ts'
import { reasonOf } from './failures.ts'
import { moveWords } from './move.ts'
import { STARTING } from './starting.ts'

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

const UNKNOWN: State = { words: 'Unknown state', stage: 'draft' }

export function stateOf({ state, moving }: Pick<WorkAttempt, 'state' | 'moving'>, review: Pick<WorkReview, 'decision'> | null, starting = false): State {
  if (starting) return { words: STARTING, stage: 'running' }
  const moves = state === 'stopping' && moveWords({ moving })
  if (moves) return { ...STATES.stopping, words: moves }
  if (state !== 'done') return STATES[state] ?? UNKNOWN
  return review ? REVIEWED[review.decision] ?? UNKNOWN : { words: 'Ready for review', stage: 'review' }
}

export function gist(attempt: WorkAttempt): string {
  if (attempt.state === 'lost') return ''
  if (attempt.state === 'failed') {
    const reason = reasonOf(attempt)
    return reason && (/[!?…]$/.test(reason) ? reason : `${reason}.`)
  }
  if (attempt.state === 'stopped' && stopWords(attempt.reason)) return stopWords(attempt.reason)!
  if (attempt.state === 'stopped' && attempt.reason === 'factory_off') return 'The software factory was turned off.'
  if (attempt.state === 'stopped' && attempt.reason === 'build_not_open') return NOT_OPEN
  if (!attempt.evidence) return ''
  const checks = checkRows(attempt)
  const open = checks.flatMap(({ name, status }) => status === 'passed' ? [] : [`${name} ${checkLook(status).counted}`])
  const shown = open.length > 2 ? [`${open.length} of ${checks.length} checks didn’t pass`] : open
  const said = [filesOf(attempt.evidence)?.words ?? 'No files changed', ...shown].join(', ')
  return `${said}.`
}

type Verdicts = Pick<WorkReview, 'note' | 'criteria'>

export function buildNote(n: number, latest: Pick<WorkAttempt, 'n'> | null, computer: string, review: Verdicts | null, onto?: number): string {
  const base = noteOf(n, latest, computer, review)
  return onto ? `${base} The folder holds the files of pull request #${onto}, including changes other people made.` : base
}

function noteOf(n: number, latest: Pick<WorkAttempt, 'n'> | null, computer: string, review: Verdicts | null): string {
  if (!latest) return `Starts attempt ${n} on ${computer}.`
  const open = review && sentBack(review.criteria)
  const gets = [...(review?.note.trim() ? ['your note'] : []), ...(open ? [open] : [])]
  return gets.length ? `The agent gets ${gets.join(' and ')}.` : `Starts attempt ${n}. Attempt ${latest.n} stays here.`
}
