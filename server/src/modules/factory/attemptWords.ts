import type { WorkAttempt, WorkFailure } from '../../../../shared/index.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { RunView } from '../runs/index.ts'

const NOTHING_SAID = 'The run failed.'

const WORDS: Partial<Record<WorkFailure, string>> = {
  model: 'The chosen model can’t be used with this account. Choose another model, then build again.',
  conversation_too_long: 'This work is too long for the model. Split the work order into smaller ones, then build those.',
  source_unreachable: 'The computer couldn’t reach the AI service. Check that it’s connected to the internet, then build again. If it is, wait a few minutes first.',
}

export function errorOf({ state, reason, error }: Pick<RunView, 'state' | 'reason' | 'error'>): string | null {
  if (state !== 'failed' || (error && error !== NOTHING_SAID) || !reason || !Object.hasOwn(WORDS, reason)) return error
  return WORDS[reason as WorkFailure] ?? error
}

export const forPage = <T extends Pick<WorkAttempt, 'target'>>(attempt: T, page: PageAgents): T => ({ ...attempt, target: page.work(attempt.target) })
