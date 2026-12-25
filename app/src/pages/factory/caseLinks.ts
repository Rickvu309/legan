import type { CaseCheck, CriterionLink, ProofKind, Requirement, TestCase } from '../../../../shared/index.ts'

export const PROOFS = ['command', 'picture', 'person'] as const satisfies readonly ProofKind[]

type Written = { [K in 'requirement' | 'criterion' | 'also' | 'proof']?: unknown }

const filled = (value: unknown): value is string => typeof value === 'string' && value !== ''

export const proofOf = ({ proof }: Written): ProofKind => PROOFS.find(one => one === proof) ?? 'person'

export function alsoOf({ also }: Written): CriterionLink | null {
  if (typeof also !== 'object' || also === null) return null
  const { requirement, criterion } = also as Written
  return filled(requirement) && filled(criterion) ? { requirement, criterion } : null
}

export function linksOf(testCase: Pick<TestCase, 'requirement' | 'criterion' | 'also'>): CriterionLink[] {
  const { requirement, criterion } = testCase
  const also = alsoOf(testCase)
  return [...(filled(requirement) && filled(criterion) ? [{ requirement, criterion }] : []), ...(also ? [also] : [])]
}

export type Checked = Pick<Requirement, 'key' | 'criteria' | 'archivedAt'>

export function outdated(checks: readonly CaseCheck[], find: (requirement: string) => Checked | null | undefined): string | null {
  for (const { requirement, criterion, text } of checks) {
    const found = find(requirement)
    if (!found) return 'The requirement that this test case checks was deleted. Reject it, or ask Legan for another one.'
    if (found.archivedAt) return `${found.key} is archived. Restore it first.`
    const now = found.criteria.find(one => one.id === criterion)
    if (!now) return `${found.key} no longer has the criterion that this test case checks. Reject it, or ask Legan for another one.`
    if (now.text.trim() !== text.trim()) return `A criterion of ${found.key} changed after this test case was written. Ask Legan to write it again.`
  }
  return null
}
