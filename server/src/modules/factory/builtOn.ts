import type { WorkBuiltOn } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'

type Before = { earlier: { attempt: number; head: string | null }; gone: boolean; computer: string; comes: boolean; noReport: boolean }

export function builtOnAt({ earlier: { attempt, head }, gone, computer, comes, noReport }: Before): WorkBuiltOn {
  if (head) return { attempt, how: 'commit', ...(noReport && { noReport: true as const }) }
  if (gone) return { attempt, how: 'summary', computer, why: 'commit_missing' }
  return comes ? { attempt, how: 'summary', computer, coming: true } : { attempt, how: 'summary' }
}

export function builtOnNow(before: WorkBuiltOn | null, { codeStart, work }: Pick<RunView, 'codeStart' | 'work'>): WorkBuiltOn | null {
  const code = work?.action === 'build' ? work.code : undefined
  if (!before || !codeStart || !code || (work?.action === 'build' && work.resumed && code.attempt === work.attempt)) return before
  const { attempt, unfinished, noReport } = before
  const from = { attempt, ...(unfinished && { unfinished }) }
  return codeStart.how === 'commit' ? { ...from, how: 'commit' } : { ...from, how: 'summary', computer: code.computer, ...(codeStart.why && { why: codeStart.why }), ...(noReport && { noReport }) }
}
