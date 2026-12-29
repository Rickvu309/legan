import type { AgentRun, Computer, SessionRun } from '../../../../../shared/index.ts'
import { canBeStopped, stopsWhenBack } from '../../../lib/stopping/stopping.ts'

export type SlideCount = { run: string | undefined; steps: number }

export function previewSteps(run: string | undefined, count: SlideCount | null) {
  return count && count.run === run ? count.steps : 0
}

const CUT_SHORT: Partial<Record<string, string>> = {
  done: 'These slides weren’t saved. Check the chat.',
  waiting_input: 'Legan needs your input in the chat.',
  failed: 'Legan couldn’t finish this deck. These slides aren’t saved.',
  stopped: 'You stopped this deck. These slides aren’t saved.',
}

type LostRun = Pick<AgentRun, 'machine' | 'stopRequested'>

function lostNote({ machine, stopRequested }: LostRun, computers: readonly Pick<Computer, 'id' | 'name' | 'status'>[]): string {
  const run = { state: 'lost' as const, machine, stopRequested }
  const next = canBeStopped(run, computers) ? 'It goes on when the computer is back.' : stopsWhenBack(run, computers.find(({ id }) => id === machine)) ?? 'These slides aren’t saved.'
  return `Legan lost contact with the computer making this deck. ${next}`
}

export function previewStatus(run: Pick<SessionRun, 'state' | 'saving'> | undefined, progress: string, record: LostRun = { machine: null, stopRequested: false }, computers: readonly Pick<Computer, 'id' | 'name' | 'status'>[] = []) {
  if (run?.state === 'done' && run.saving) return { line: 'Saving the deck…', note: undefined }
  const note = run?.state === 'lost' ? lostNote(record, computers) : CUT_SHORT[run?.state ?? '']
  return { line: progress, note }
}

export function previewId(run: string, docs: readonly { id: string }[], linked: readonly string[]) {
  const id = `deck-${run}`
  return linked.includes(id) || docs.some(d => d.id === id) ? null : id
}
