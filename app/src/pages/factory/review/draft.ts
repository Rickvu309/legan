import type { Block, Criterion, CriterionVerdict, SpecKind } from '../../../../../shared/index.ts'
import { saveDraft, useDraft } from '../../../lib/drafts.ts'
import { getState } from '../../../lib/store.ts'

export type Verdict = CriterionVerdict['verdict']

export type SpecChange = { kind: SpecKind; of: string; title: string; body: Block[]; criteria: Criterion[]; why: string; unfinished?: true }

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
  return { kind: value['kind'], of: text(value['of']), title: text(value['title']), body: value['body'] as Block[], criteria: value['criteria'] as Criterion[], why: text(value['why']), ...(value['unfinished'] === true && { unfinished: true }) }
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

export type DraftChange = Partial<ReviewDraft> | ((now: ReviewDraft) => Partial<ReviewDraft>)

export function useReviewDraft(attempt: string): [ReviewDraft, (change: DraftChange) => void, () => void] {
  const key = `factory:review:${attempt}` as const
  const [saved] = useDraft(key)
  const set = (change: DraftChange) => {
    const now = readDraft(getState().composerDrafts[key] ?? '')
    saveDraft(key, writeDraft({ ...now, ...(typeof change === 'function' ? change(now) : change) }))
  }
  return [readDraft(saved), set, () => saveDraft(key, '')]
}

const isWhole = ({ why, title }: SpecChange): boolean => !!why.trim() && !!title.trim()

export function typedInto(now: SpecChange | null, start: SpecChange, typed: Partial<SpecChange>, isSame: (change: SpecChange) => boolean): SpecChange | null {
  const { unfinished, ...before } = now?.of === start.of ? now : { ...start, unfinished: true as const }
  const next = { ...before, ...typed }
  const same = isSame(next)
  if (same && !next.why.trim()) return null
  return unfinished || same || !isWhole(next) ? { ...next, unfinished: true } : next
}

export const finished = ({ unfinished: _, ...change }: SpecChange): SpecChange => change
