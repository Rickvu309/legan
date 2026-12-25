import type { FactorySuggestion, KnownCases, TestCase } from '../../../../../shared/index.ts'

type Known = { testCases: readonly Pick<TestCase, 'id' | 'key'>[]; suggestions: readonly Pick<FactorySuggestion, 'id' | 'made' | 'record'>[] }

const NAMED = 3

const madeOf = (id: string, { suggestions }: Known): string => suggestions.find(one => one.id === id)?.made ?? id

export const knowsCase = (tests: KnownCases | undefined, testCase: string, known: Known): boolean => !!tests?.cases.some(id => madeOf(id, known) === testCase)

export function knownCasesText({ cases, how }: KnownCases, known: Known): string | null {
  const names = [...new Set(cases.flatMap(id => {
    const key = known.testCases.find(one => one.id === madeOf(id, known))?.key
    const title = known.suggestions.find(one => one.id === id)?.record?.title
    return key ? [key] : title ? [`“${title}”`] : []
  }))]
  if (!names.length) return how === 'included' ? 'Includes the steps of a test case' : null
  const shown = names.length > NAMED + 1 ? [...names.slice(0, NAMED), `${names.length - NAMED} more test cases`] : names
  const listed = shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0]
  return how === 'included' ? `Includes the steps of ${listed}` : `Written by an agent that had read ${listed}`
}
