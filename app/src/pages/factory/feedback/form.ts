import type { FeedbackType } from '../../../../../shared/index.ts'
import { TYPES } from './model.ts'

export type FeedbackForm = { from: string; source: string; type: FeedbackType }

const parsed = (saved: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(saved)
    return typeof value === 'object' && value ? { ...value } : {}
  } catch {
    return {}
  }
}

const text = (value: unknown): string => typeof value === 'string' ? value : ''

export function readForm(saved: string): FeedbackForm {
  const { from, source, type } = parsed(saved)
  return { from: text(from), source: text(source), type: TYPES.find(id => id === type) ?? 'other' }
}

export const writeForm = (form: FeedbackForm): string => form.from || form.source || form.type !== 'other' ? JSON.stringify(form) : ''
