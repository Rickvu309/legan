import type { WorkOrder } from '../../../../../shared/index.ts'

type Draft = Pick<WorkOrder, 'pins' | 'body' | 'criteria' | 'repository'>

const hasText = (body: WorkOrder['body']): boolean => body.some(block => 'text' in block && typeof block.text === 'string' && block.text.trim() !== '')

export function missingOf({ pins, body, criteria, repository }: Draft): string | null {
  if (!pins) return 'Pick an approved blueprint first.'
  if (!hasText(body)) return 'Write what to build first.'
  if (!criteria.some(one => one.text.trim())) return 'Add an acceptance criterion first.'
  if (!repository) return 'Choose a repository first.'
  return null
}
