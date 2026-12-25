import type { TestCase, TestResult, TestRun, TestStatus } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import type { DraftKey } from '../kit/edits.ts'
import { saveDraft, useDraft } from '../../../lib/drafts.ts'
import { navigate } from '../../../lib/router.ts'
import { getState } from '../../../lib/store.ts'
import { forgetEvidence } from './evidence.ts'
import { RESULT } from './marks.tsx'
import { nextToTest, resultsOf, type Orders } from './model.ts'
import { testResults } from './sending.ts'
import { recordResult, runPath, takeBack, type Outcome } from './store.ts'

export type ResultDraft = { status: TestStatus; step: string | null; note: string; away?: boolean }

export const draftKey = (run: string, testCase: string): DraftKey => `factory:result:${run}:${testCase}`

const isDraft = (value: unknown): value is ResultDraft => typeof value === 'object' && value !== null && 'status' in value && typeof value.status === 'string' && value.status in RESULT && 'note' in value && typeof value.note === 'string'

function read(text: string): ResultDraft | null {
  try {
    const value: unknown = JSON.parse(text || 'null')
    return isDraft(value) ? value : null
  } catch {
    return null
  }
}

export function useResultDraft(run: string, testCase: string): [ResultDraft | null, (draft: ResultDraft | null) => void] {
  const [text, setText] = useDraft(draftKey(run, testCase))
  return [read(text), draft => setText(draft ? JSON.stringify(draft) : '')]
}

export const startDraft = (run: string, testCase: string, status: TestStatus): void => {
  const key = draftKey(run, testCase)
  const now = read(getState().composerDrafts[key] ?? '')
  saveDraft(key, JSON.stringify({ step: null, note: '', ...now, status, away: false }))
}

export function goToNext(run: TestRun, testCase: TestCase, orders: Orders): void {
  const next = nextToTest(run, resultsOf(testResults()), orders, testCase.id)
  navigate(runPath(run, getState().testCases?.find(one => one.id === next)), { replace: true })
}

export function record(run: TestRun, testCase: TestCase, outcome: Outcome, orders: Orders, { stay = false, undo = true }: { stay?: boolean; undo?: boolean } = {}): TestResult {
  const result = recordResult(run, testCase, outcome)
  saveDraft(draftKey(run.id, testCase.id), '')
  forgetEvidence(draftKey(run.id, testCase.id))
  if (outcome.status !== 'untested' && !stay) goToNext(run, testCase, orders)
  toast(outcome.confirms ? `${testCase.key} confirmed` : outcome.status === 'untested' ? `${testCase.key} cleared` : `${testCase.key} ${RESULT[outcome.status].label.toLowerCase()}`, {
    replaceKey: 'test-result',
    ...(undo && { action: 'Undo', onAction: () => {
      takeBack(result)
      if (!stay) navigate(runPath(run, testCase), { replace: true })
    } }),
  })
  return result
}
