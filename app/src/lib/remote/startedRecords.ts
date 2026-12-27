import type { AppState } from '../store.ts'
import type { Data } from './records.ts'
import { isData } from './stored.ts'

type Unsaved = NonNullable<AppState['leaving']>['left'][number]

const IN_FACTORY = 'factory:new:'
const LONGEST_TITLE = 120

export const startsRecord = (key: string): boolean => key.startsWith(IN_FACTORY)

const isFilled = (value: unknown): boolean => (typeof value === 'string' ? !!value.trim() : Array.isArray(value) ? value.some(isFilled) : isData(value) ? Object.values(value).some(isFilled) : value !== null && value !== undefined)

const parsed = (saved: string): unknown => {
  try {
    return JSON.parse(saved)
  } catch {
    return null
  }
}

function titleIn(texts: unknown[]): string {
  const text = texts.find((one): one is string => typeof one === 'string' && !!one.trim()) ?? ''
  const letters = Array.from(text.trim().split(/[\n\r\u2028\u2029]/)[0]!.trim())
  return letters.length > LONGEST_TITLE ? `${letters.slice(0, LONGEST_TITLE - 1).join('').trimEnd()}…` : letters.join('')
}

function item(id: string, texts: unknown[]): Unsaved[] {
  const title = titleIn(texts)
  return [{ collection: 'started', id, stuck: true, ...(title && { title }) }]
}

const isToolFilled = (tool: unknown): boolean => isData(tool) && (isFilled(tool['values']) || (Array.isArray(tool['files']) && tool['files'].some(file => isData(file) && file['state'] !== 'failed')))

export function startedIssue(slot: string, form: Data): Unsaved[] {
  const { title, description, links, subs, tool } = form
  return isFilled([title, description, links, subs]) || isToolFilled(tool) ? item(slot, [title, description, ...(Array.isArray(subs) ? subs : [])]) : []
}

export function startedInFactory(key: string, saved: string): Unsaved[] {
  if (!saved.trim()) return []
  if (key.startsWith(`${IN_FACTORY}feedback`)) return item(key, [saved])
  const form = parsed(saved)
  if (!isData(form)) return item(key, [])
  const { title, text, extra } = form
  return isFilled([title, text, extra]) ? item(key, [title, text]) : []
}
