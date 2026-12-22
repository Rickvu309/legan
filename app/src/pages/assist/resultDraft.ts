import type { SessionActivity } from '../../../../shared/index.ts'
import type { ResultItem } from './resultCard.ts'

type Step = Pick<SessionActivity, 'id' | 'type' | 'body' | 'action'> & { runId?: string | undefined }

export type ResultDraft = { run: string; step: string; kind: ResultItem['kind']; text: string }

const FILES: Record<string, { kind: ResultItem['kind']; said: string }> = {
  'report.md': { kind: 'document', said: 'the document' },
  'deck.json': { kind: 'deck', said: 'the deck' },
}
const RESULT_FILE = / (report\.md|deck\.json)$/

const FOLDERS = /(^|\s)(?!\S*:\/\/)(?:[^\s/]*\/)+([^\s/]+\.\w{1,8})(?=\s|$)/g

export const plainLabel = (label: string): string => label.startsWith('Used ') ? 'Took a step' : label.replace(RESULT_FILE, (_, file: string) => ' ' + FILES[file]!.said).replace(FOLDERS, '$1$2')

export function draftOf(steps: readonly Step[], run: string | undefined, held: ResultDraft | null): ResultDraft | null {
  const mine = held && held.run === run ? held : null
  const step = steps.findLast(a => a.runId === run && a.type === 'action' && a.action?.state === 'active' && a.body !== undefined)
  const file = step && RESULT_FILE.exec(step.action!.label)?.[1]
  if (!run || !step || !file) return mine
  const { kind } = FILES[file]!
  if (mine && mine.kind === kind && mine.step !== step.id && step.action!.tool !== 'Write') return mine
  if (mine && mine.step === step.id && mine.text === step.body) return mine
  return { run, step: step.id, kind, text: step.body! }
}

function said(json: string): string {
  try {
    return String(JSON.parse(json)).replace(/\s+/g, ' ').trim()
  } catch {
    return ''
  }
}

export const slideTitles = (text: string): string[] => [...text.matchAll(/"title"\s*:\s*("(?:[^"\\]|\\.)*")/g)].map(match => said(match[1]!)).filter(Boolean)

export function draftTitle({ kind, text }: Pick<ResultDraft, 'kind' | 'text'>): string {
  if (kind === 'deck') return slideTitles(text)[0] ?? 'New deck'
  return /^#[ \t]+(.+)\n/m.exec(text)?.[1]?.trim() ?? 'New document'
}

export function draftSize({ kind, text }: Pick<ResultDraft, 'kind' | 'text'>): string | null {
  const n = kind === 'deck' ? slideTitles(text).length : text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length
  if (!n) return null
  const word = kind === 'deck' ? 'slide' : 'word'
  return `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`
}
