import type { SourceAnswer, WorkAttempt, WorkFailure } from '../../../../shared/index.ts'
import { HttpError } from '../../platform/index.ts'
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

const AT_ONCE: ReadonlySet<string> = new Set(['agent_not_for_builds', 'account_not_lent', 'agent_not_open', 'agent_not_chosen'])

export function refuseAtOnce(refused: SourceAnswer['refused']): void {
  if (refused && AT_ONCE.has(refused.reason)) throw new HttpError(409, refused.reason, refused.text)
}

export const forPage = <T extends Pick<WorkAttempt, 'target'>>(attempt: T, page: PageAgents): T => ({ ...attempt, target: page.work(attempt.target) })
