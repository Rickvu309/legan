import type { KnownCases as Tests } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { knowsCase, knownCasesText } from './knownCases.ts'
import './tests.css'

const NONE: never[] = []

export function KnownCases({ tests }: { tests: Tests | undefined }) {
  const testCases = useStore(s => s.testCases) ?? NONE
  const suggestions = useStore(s => s.factorySuggestions) ?? NONE
  const text = tests && knownCasesText(tests, { testCases, suggestions })
  return text ? <p className="tst-hint">{text}</p> : null
}

export function BuilderKnew({ order, testCase }: { order: string | null | undefined; testCase: string }) {
  const tests = useStore(s => s.workOrders?.find(one => one.id === order)?.tests)
  const suggestions = useStore(s => s.factorySuggestions) ?? NONE
  return knowsCase(tests, testCase, { testCases: NONE, suggestions }) ? <p className="tst-hint">The agent that built this may have seen these steps.</p> : null
}
