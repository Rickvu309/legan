import type { SessionActivity } from '../../../../shared/index.ts'
import type { ResultItem } from './resultCard.ts'

type Step = Pick<SessionActivity, 'id' | 'type' | 'body' | 'action'> & { runId?: string | undefined }

export type ResultDraft = { run: string; step: string; kind: ResultItem['kind']; text: string; steps?: number }

const SLIDE_TOOLS = 'mcp__legan__'
const DECK_TOOL = SLIDE_TOOLS + 'airdesign_execute'

export const slideSteps = (steps: readonly Pick<Step, 'runId' | 'action'>[], run: string | undefined): number => steps.filter(a => a.runId === run && a.action?.tool.startsWith(SLIDE_TOOLS) && a.action.state !== 'active').length

const FILES: Record<string, { kind: ResultItem['kind']; said: string }> = {
  'report.md': { kind: 'document', said: 'the document' },
  'deck.json': { kind: 'deck', said: 'the deck' },
}
export const WORKING_FILES: ReadonlySet<string> = new Set([...Object.keys(FILES), 'template.json'])
const RESULT_FILE = / (report\.md|deck\.json)$/
const CHECKS_FILE = / checks\.json$/
const TEMPLATE_FILE = / template\.json$/

const FOLDERS = /(^|\s)(?!\S*:\/\/)(?:[^\s/]*\/)+([^\s/]+\.\w{1,8})(?=\s|$)/g

export const plainLabel = (label: string): string => label.startsWith('Used ') ? 'Took a step' : label.replace(RESULT_FILE, (_, file: string) => ' ' + FILES[file]!.said).replace(CHECKS_FILE, ' the points to check').replace(TEMPLATE_FILE, ' the template details').replace(FOLDERS, '$1$2')

export function draftOf(steps: readonly Step[], run: string | undefined, held: ResultDraft | null): ResultDraft | null {
  const mine = held && held.run === run ? held : null
  if (run && steps.some(a => a.runId === run && a.action?.tool === DECK_TOOL)) {
    const done = slideSteps(steps, run)
    return mine?.steps === done ? mine : { run, step: 'slides', kind: 'deck', text: '', steps: done }
  }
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

type Built = { waiting?: boolean | undefined; slides: readonly { ready?: boolean }[] }

export const finishedSlides = <S extends { ready?: boolean }>(slides: readonly S[]): S[] => slides.some(slide => slide.ready !== undefined) ? slides.filter(slide => slide.ready) : [...slides]

export function builtSize(deck: Built | null, changing: boolean): string | null {
  if (!deck) return changing ? null : 'Planning the slides'
  const { slides, waiting } = deck
  if (waiting) return 'Waiting for a free place'
  const total = `${slides.length} slide${slides.length === 1 ? '' : 's'}`
  if (changing || !slides.length) return total
  return slides.some(slide => slide.ready !== undefined) ? `${finishedSlides(slides).length} of ${total}` : `${total} so far`
}

export function resultLine(items: Pick<ResultItem, 'kind'>[], files: { path: string }[], saving: boolean, slides = false) {
  if (!items.length) return saving ? 'Saving the result…' : 'The result wasn’t saved as a document.'
  const saved = new Set(items.map(item => item.kind))
  if (saved.size === 2) return ''
  const missing = saved.has('deck') ? 'document' : 'deck'
  if (files.some(file => FILES[file.path]?.kind === missing) || (missing === 'deck' && slides)) {
    return saving ? `Saving the ${missing}…` : `The ${missing} wasn’t saved.`
  }
  if (slides || files.some(file => FILES[file.path])) return ''
  return saving ? 'Saving another result…' : 'Another result wasn’t saved.'
}
