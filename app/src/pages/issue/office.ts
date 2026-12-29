import type { useUploads } from '../../lib/uploads/uploads.ts'
import { OFFICE_TOOLS, type OfficeTool, type OfficeToolInput } from './officeTools.ts'

export type ToolFile = ReturnType<typeof useUploads>['files'][number]
export type ToolDraft = { id: string; values: Record<string, string>; files: ToolFile[]; issueText?: true; tried?: true }
type Named = { id: string; name: string }
export type Choices = { templates: readonly Named[]; documents: readonly Named[] }
type ToolStart = { prompt: string; tool: { id: string; template?: string }; files: { fileId: string; name: string }[]; sources: string[] }

const MOST_TEXT = 100_000
const MOST_FILES = 50
const TOO_MANY = `Attach up to ${MOST_FILES} files.`
const TOO_LONG = 'This is too long to send. Attach it as a file.'
const SHORTEN = 'This is too long to send. Shorten it.'
const GONE = { template: 'This template was deleted. Choose another one.', document: 'This document is no longer in Legan. Choose another one.' }
const UNFINISHED = 'Didn’t finish uploading. Attach it again.'

export const toolOf = (draft: ToolDraft | null | undefined): OfficeTool | undefined => OFFICE_TOOLS.find(tool => tool.id === draft?.id)
export const takes = (input: OfficeToolInput, kind: OfficeToolInput['takes'][number]): boolean => input.takes.includes(kind)
const WORDS = new Set(OFFICE_TOOLS.flatMap(tool => tool.inputs).filter(input => takes(input, 'text')).map(input => input.id))
export const isWords = (id: string): boolean => WORDS.has(id)
export const valueOf = (draft: ToolDraft, input: OfficeToolInput): string => draft.values[input.id] ?? (input.start === undefined ? '' : String(input.start))

export const pastedInto = (draft: ToolDraft | null | undefined): OfficeToolInput | undefined => toolOf(draft)?.inputs.find(input => takes(input, 'text') && takes(input, 'file'))

export const pointsToIssue = (draft: ToolDraft, input: OfficeToolInput): boolean => !!draft.issueText && pastedInto(draft)?.id === input.id
export const hasInputs = (draft: ToolDraft | null | undefined): draft is ToolDraft => !!draft && (draft.files.length > 0 || Object.values(draft.values).some(value => value.trim()))

export function openTool(before: ToolDraft | null, id: string, { text = '', files = [], outside = false }: { text?: string; files?: ToolFile[]; outside?: boolean } = {}): ToolDraft {
  const points = before ? before.issueText : outside && text.trim() ? true : undefined
  const draft = { id, values: before?.values ?? {}, files: before?.files.length ? before.files : files, ...(points && { issueText: points }) }
  if (outside) return draft
  const pasted = pastedInto(draft)
  return pasted && text.trim() && !draft.values[pasted.id]?.trim() ? { ...draft, values: { ...draft.values, [pasted.id]: text } } : draft
}

export function readTool(saved: unknown): ToolDraft | null {
  const { id, values, files, issueText, tried } = (saved && typeof saved === 'object' ? saved : {}) as Partial<ToolDraft>
  if (typeof id !== 'string' || !values || typeof values !== 'object' || !Array.isArray(files)) return null
  const draft = { id, values: Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === 'string')), files: files.filter(file => typeof file?.key === 'string' && typeof file.name === 'string'), ...(issueText === true && { issueText }), ...(tried === true && { tried }) }
  return toolOf(draft) ? draft : null
}

export function parseTool(saved: string): ToolDraft | null {
  try {
    return readTool(JSON.parse(saved || 'null'))
  } catch {
    return null
  }
}

export const stopped = (files: ToolFile[], going: (key: string) => ToolFile | undefined): ToolFile[] => files.map(file => (file.state === 'uploading' ? going(file.key) ?? { ...file, state: 'failed', error: UNFINISHED } : file))

export function sendingFiles() {
  const going = new Map<string, ToolFile>()
  const now = (files: ToolFile[]) => stopped(files, key => going.get(key))
  return {
    now,
    change: (files: ToolFile[], fn: (list: ToolFile[]) => ToolFile[]): ToolFile[] => {
      const next = fn(now(files))
      for (const file of next) if (file.state === 'uploading') going.set(file.key, file)
      return next
    },
    settle: (key: string, fn: (list: ToolFile[]) => ToolFile[]) => {
      const was = going.get(key)
      const [next] = was ? fn([was]) : []
      if (next) going.set(key, next)
      else going.delete(key)
    },
  }
}

function chosen(draft: ToolDraft, input: OfficeToolInput, choices: Choices): { kind: 'template' | 'document'; name: string | undefined } | null {
  const kind = takes(input, 'template') ? 'template' : takes(input, 'document') ? 'document' : null
  const id = kind && valueOf(draft, input)
  return kind && id ? { kind, name: choices[`${kind}s`].find(choice => choice.id === id)?.name } : null
}
export const chosenTitle = (doc: { title?: string | undefined }): string => doc.title?.trim() || 'Untitled'

export function withoutGone(draft: ToolDraft, choices: Choices): ToolDraft {
  const gone = draft.files.length ? toolOf(draft)?.inputs.find(input => takes(input, 'document') && takes(input, 'file') && isGone(problemOf(draft, input, choices) ?? undefined)) : undefined
  return gone ? { ...draft, values: { ...draft.values, [gone.id]: '' } } : draft
}

const sentFiles = (draft: ToolDraft): ToolFile[] => (toolOf(draft)?.inputs.some(input => takes(input, 'file') && !(takes(input, 'document') && valueOf(draft, input))) ? draft.files.filter(file => file.state === 'ready') : [])
export const chosenName = (draft: ToolDraft, input: OfficeToolInput, choices: Choices): string | undefined => chosen(draft, input, choices)?.name

function problemOf(draft: ToolDraft, input: OfficeToolInput, choices: Choices): string | null {
  const pick = chosen(draft, input, choices)
  if (pick) return pick.name === undefined ? GONE[pick.kind] : null
  if (takes(input, 'file') && draft.files.filter(file => file.state !== 'failed').length > MOST_FILES) return TOO_MANY
  const value = valueOf(draft, input).trim()
  const missing = input.missing ?? ''
  if (takes(input, 'number')) return /^\d+$/.test(value) && Number(value) >= (input.min ?? 0) && Number(value) <= (input.max ?? Infinity) ? null : missing
  const given = pointsToIssue(draft, input) || (takes(input, 'text') && value) || (takes(input, 'file') && draft.files.some(file => file.state !== 'failed'))
  return given || input.optional ? null : missing
}

export function problems(draft: ToolDraft, choices: Choices): Record<string, string> {
  const inputs = toolOf(draft)?.inputs ?? []
  const found = Object.fromEntries(inputs.flatMap(input => { const problem = problemOf(draft, input, choices); return problem === null ? [] : [[input.id, problem]] }))
  if (Object.keys(found).length || toolMessage(draft, choices).length <= MOST_TEXT) return found
  const longest = inputs.filter(input => takes(input, 'text')).sort((a, b) => valueOf(draft, b).length - valueOf(draft, a).length)[0]
  return longest ? { [longest.id]: takes(longest, 'file') ? TOO_LONG : SHORTEN } : found
}

export const isGone = (problem: string | undefined): boolean => problem === GONE.template || problem === GONE.document
export const showsAtOnce = (problem: string | undefined): boolean => problem === TOO_MANY || isGone(problem)

export function toolMessage(draft: ToolDraft, choices: Choices): string {
  const tool = toolOf(draft)
  if (!tool) return ''
  const files = sentFiles(draft).map(file => file.name).join(', ')
  return [tool.name, ...tool.inputs.flatMap(input => {
    const picks = takes(input, 'template') || takes(input, 'document')
    const said = [pointsToIssue(draft, input) && 'the text of this issue', picks ? chosenName(draft, input, choices) : valueOf(draft, input).trim(), takes(input, 'file') && files].filter(Boolean).join('\n')
    return said ? [`${input.label}:${said.includes('\n') ? '\n' : ' '}${said}`] : []
  })].join('\n\n')
}

export function toolStart(draft: ToolDraft, choices: Choices): ToolStart {
  const inputs = toolOf(draft)?.inputs ?? []
  const picked = (kind: 'template' | 'document') => inputs.filter(input => takes(input, kind)).map(input => valueOf(draft, input)).find(Boolean)
  const template = picked('template'), document = picked('document')
  return {
    prompt: toolMessage(draft, choices),
    tool: { id: draft.id, ...(template && { template }) },
    files: sentFiles(draft).map(file => ({ fileId: file.fileId!, name: file.name })),
    sources: document ? [document] : [],
  }
}
