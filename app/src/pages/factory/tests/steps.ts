import type { TestStep } from '../../../../../shared/index.ts'

export const isWritten = (step: TestStep): boolean => !!(step.action.trim() || step.expected.trim())

export const written = (steps: readonly TestStep[]): TestStep[] => steps.filter(isWritten)

export function withLastEmpty(steps: readonly TestStep[], newId: () => string): TestStep[] {
  const last = steps.at(-1)
  return last && !isWritten(last) ? [...steps] : [...steps, { id: newId(), action: '', expected: '' }]
}

export function movedStep(steps: readonly TestStep[], id: string, by: 1 | -1): TestStep[] | null {
  const list = written(steps)
  const at = list.findIndex(one => one.id === id)
  const step = list[at]
  if (!step || !list[at + by]) return null
  return list.toSpliced(at, 1).toSpliced(at + by, 0, step)
}

const LEAD = /^\s*(?:[-*•]|\d+[.)])\s+/
const EXPECTED = /^\s*\**(?:Expected|Kết quả mong đợi|Mong đợi)\**\s*:\**\s*/i

export function pastedSteps(text: string, newId: () => string): TestStep[] {
  const steps: TestStep[] = []
  for (const line of text.split(/\r?\n/).map(one => one.trim()).filter(Boolean)) {
    const last = steps.at(-1)
    if (EXPECTED.test(line) && last) last.expected = [last.expected, line.replace(EXPECTED, '')].filter(Boolean).join(' ')
    else steps.push({ id: newId(), action: line.replace(LEAD, ''), expected: '' })
  }
  return steps
}
