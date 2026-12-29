import type { SessionRun } from '../../../../../shared/index.ts'

export type SlideCount = { run: string | undefined; steps: number }

export function previewSteps(run: string | undefined, count: SlideCount | null) {
  return count && count.run === run ? count.steps : 0
}

const CUT_SHORT: Partial<Record<string, string>> = {
  done: 'These slides weren’t saved. Check the chat.',
  waiting_input: 'Legan needs your input in the chat.',
  failed: 'Legan couldn’t finish this deck. These slides aren’t saved.',
  stopped: 'You stopped this deck. These slides aren’t saved.',
  lost: 'Legan lost contact with the computer making this deck. It goes on when the computer is back.',
}

export function previewStatus(run: Pick<SessionRun, 'state' | 'saving'> | undefined, progress: string) {
  if (run?.state === 'done' && run.saving) return { line: 'Saving the deck…', note: undefined }
  const note = CUT_SHORT[run?.state ?? '']
  return { line: note ? '' : progress, note }
}

export function previewId(run: string, docs: readonly { id: string }[], linked: readonly string[]) {
  const id = `deck-${run}`
  return linked.includes(id) || docs.some(d => d.id === id) ? null : id
}
