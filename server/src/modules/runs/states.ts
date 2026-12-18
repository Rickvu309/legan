import type { RunOutcome } from '../workspace/index.ts'

export const RUN_STATES = ['queued', 'running', 'stopping', 'waiting_input', 'done', 'failed', 'stopped', 'lost'] as const
export type RunState = (typeof RUN_STATES)[number]

export const RUN_NOTICE: Record<RunState, RunOutcome | null> = {
  queued: 'queued',
  running: 'working',
  stopping: 'working',
  waiting_input: 'waiting_input',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped',
  lost: 'lost',
}
