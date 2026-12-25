import type { TestCase, TestResult } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { linksOf } from '../caseLinks.ts'

type Saved = (collection: 'testRuns' | 'testCases' | 'requirements', id: string) => Promise<unknown>

export async function savedFirst(result: Pick<TestResult, 'run' | 'case'>, find: (id: string) => TestCase | undefined, saved: Saved): Promise<void> {
  const unlessOffline = (error: unknown) => {
    if (!(error instanceof ApiError) || error.network) throw error
  }
  await saved('testRuns', result.run)
  await saved('testCases', result.case).catch(unlessOffline)
  const testCase = find(result.case)
  for (const { requirement } of testCase ? linksOf(testCase) : []) await saved('requirements', requirement).catch(unlessOffline)
}
