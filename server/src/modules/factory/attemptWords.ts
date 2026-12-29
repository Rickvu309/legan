import type { WorkFailure } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'

const NOTHING_SAID = 'The run failed.'

const WORDS: Partial<Record<WorkFailure, string>> = {
  model: 'The chosen model can’t be used with this account. Choose another model, then build again.',
  conversation_too_long: 'This work is too long for the model. Split the work order into smaller ones, then build again.',
  source_unreachable: 'The AI address didn’t answer. Check it on the computer that uses it, then build again.',
}

export function errorOf({ state, reason, error }: Pick<RunView, 'state' | 'reason' | 'error'>): string | null {
  if (state !== 'failed' || (error && error !== NOTHING_SAID) || !reason || !Object.hasOwn(WORDS, reason)) return error
  return WORDS[reason as WorkFailure] ?? error
}
