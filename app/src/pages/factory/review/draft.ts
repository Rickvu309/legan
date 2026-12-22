import type { Block, Criterion, CriterionVerdict, SpecKind } from '../../../../../shared/index.ts'
import { useDraft } from '../../../lib/drafts.ts'

export type Verdict = CriterionVerdict['verdict']

export type SpecChange = { kind: SpecKind; of: string; title: string; body: Block[]; criteria: Criterion[]; why: string }

export type ReviewDraft = {
  verdicts: Record<string, Verdict>
  notes: Record<string, string>
  step: 'accept' | 'changes' | null
  note: string
  acceptNote: string
  lesson: string | null
  change: SpecChange | null
}

export const EMPTY: ReviewDraft = { verdicts: {}, notes: {}, step: null, note: '', acceptNote: '', lesson: null, change: null }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const VERDICTS: readonly unknown[] = ['met', 'unmet', 'unclear']

const changeOf = (value: unknown): SpecChange | null => {
  if (!isRecord(value) || (value['kind'] !== 'requirement' && value['kind'] !== 'blueprint') || !Array.isArray(value['body']) || !Array.isArray(value['criteria'])) return null
  return { kind: value['kind'], of: text(value['of']), title: text(value['title']), body: value['body'] as Block[], criteria: value['criteria'] as Criterion[], why: text(value['why']) }
}

export function readDraft(saved: string): ReviewDraft {
  if (!saved) return EMPTY
  try {
    const value: unknown = JSON.parse(saved)
    if (!isRecord(value)) return EMPTY
    const step = value['step']
    return {
      verdicts: Object.fromEntries(Object.entries(isRecord(value['verdicts']) ? value['verdicts'] : {}).filter(([, v]) => VERDICTS.includes(v))) as Record<string, Verdict>,
      notes: Object.fromEntries(Object.entries(isRecord(value['notes']) ? value['notes'] : {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
      step: step === 'accept' || step === 'changes' ? step : null,
      note: text(value['note']),
      acceptNote: text(value['acceptNote']),
      lesson: typeof value['lesson'] === 'string' ? value['lesson'] : null,
      change: changeOf(value['change']),
    }
  } catch {
    return EMPTY
  }
}

export const writeDraft = (draft: ReviewDraft): string => {
  const blank = !Object.keys(draft.verdicts).length && !Object.values(draft.notes).some(note => note.trim()) && !draft.note.trim() && !draft.acceptNote.trim() && !draft.lesson?.trim() && !draft.change
  return blank && !draft.step && draft.lesson === null ? '' : JSON.stringify(draft)
}

export const verdictsOf = (criteria: readonly Criterion[], draft: ReviewDraft): CriterionVerdict[] => criteria.flatMap(({ id }) => {
  const verdict = draft.verdicts[id]
  const note = draft.notes[id]?.trim()
  return verdict ? [{ id, verdict, ...(note && { note }) }] : note ? [{ id, verdict: 'unclear' as const, note }] : []
})

export function useReviewDraft(attempt: string): [ReviewDraft, (change: Partial<ReviewDraft>) => void, () => void] {
  const [saved, save] = useDraft(`factory:review:${attempt}`)
  const draft = readDraft(saved)
  return [draft, change => save(writeDraft({ ...draft, ...change })), () => save('')]
}
