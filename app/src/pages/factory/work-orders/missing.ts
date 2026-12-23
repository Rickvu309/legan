import type { WorkOrder } from '../../../../../shared/index.ts'

type Draft = Pick<WorkOrder, 'pins' | 'body' | 'criteria' | 'repository'>

const hasText = (body: WorkOrder['body']): boolean => body.some(block => 'text' in block && typeof block.text === 'string' && block.text.trim() !== '')

export type MissingPart = 'blueprint' | 'text' | 'criterion' | 'repository'

export const MISSING: Record<MissingPart, string> = {
  blueprint: 'Pick an approved blueprint',
  text: 'Write what to build',
  criterion: 'Add an acceptance criterion',
  repository: 'Choose a repository',
}

export function missingParts({ pins, body, criteria, repository }: Draft): MissingPart[] {
  const has: Record<MissingPart, boolean> = { blueprint: !!pins, text: hasText(body), criterion: criteria.some(one => one.text.trim() !== ''), repository: !!repository }
  return (Object.keys(has) as MissingPart[]).filter(part => !has[part])
}

export function missingOf(draft: Draft): string | null {
  const [first] = missingParts(draft)
  return first ? `${MISSING[first]} first.` : null
}
