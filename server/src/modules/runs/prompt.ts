import { createHash } from 'node:crypto'

export const QUESTION_PREFIX = 'LEGAN_QUESTION:'

export type PromptIssue = { id: string; title: string; description?: string | null }
export type PromptDocument = { id: string; title: string; kind: 'document' | 'deck' }
export type PromptProject = { id: string; name: string; client?: string | null; description?: string | null; notes: Array<{ name: string; lines: string[] }> }
export type PromptSources = { documents: Array<{ id: string; title: string; lines: string[] }>; issues: PromptIssue[] }

export type PromptMessage = { from: 'person' | 'legan'; text: string }

export type PromptInput = {
  issue: PromptIssue | null
  document: PromptDocument | null
  project: PromptProject | null
  sources: PromptSources
  attached: readonly string[]
  held: readonly string[]
  earlier: readonly PromptMessage[]
  files: string[]
  earlierFiles: string[]
  message: string
  resuming: boolean
  retry?: boolean
  instructions?: string | null
  context?: string | null
  noWeb?: { allowOn: string | null } | null
}

const rules = (noWeb: PromptInput['noWeb']) => [
  'You are Legan, working in this folder on the person’s computer. Save every file you produce in this folder; Legan sends what you change back to the person.',
  'Write your final answer for the person in the language of their request. Do not mention this folder’s path.',
  noWeb && `You cannot use the web in this work, because part of it comes from someone else. If the request needs the web, do what the files allow and say in your answer that ${noWeb.allowOn ? `the web was not used, and that the person can allow it on ${noWeb.allowOn} in Legan` : 'the web was not used'}.`,
  `If you need information you cannot find in these files${noWeb ? '' : ' or on the web'}, do not guess. End your turn with one line that starts with ${QUESTION_PREFIX} followed by your question, and stop. The person’s answer comes back in this conversation.`,
]

const RETRY = 'An earlier attempt at this request did not finish. Files it saved may already be in this folder: check them, keep what is right and finish the work, rather than starting over.'

const indent = (text: string) => text.trim().replace(/\n/g, '\n  ')

const TEXT_COPY = /\.(docx|pptx|xlsx|pdf)\.txt$/i

const COPIES = 'Each file ending in .txt next to a Word, PowerPoint, Excel or PDF file of the same name holds the text Legan read from it, with its page, slide or sheet row in brackets. Read that copy, not the original.'

function filesLine(files: string[], earlier: string[], resuming: boolean): string {
  const all = new Set([...files, ...earlier])
  return [
    files.length ? `The files for this request are in this folder: ${files.join(', ')}.` : !resuming && 'The person gave you no files for this request.',
    earlier.length > 0 && `Files from earlier in this conversation are in this folder too: ${earlier.join(', ')}.`,
    [...all].some(f => TEXT_COPY.test(f) && all.has(f.slice(0, -4))) && COPIES,
  ].filter(Boolean).join('\n')
}

type Piece = { id: string; title: string; state: 'new' | 'changed' | 'held'; label: string; body: string }

const versioned = (held: readonly string[]) => (id: string, title: string, lines: string[]): Piece => {
  const body = lines.map(line => '  ' + line).join('\n')
  const version = createHash('sha256').update(`${title}\n${body}`).digest('hex').slice(0, 12)
  const mark = `(id ${id}, version `
  const last = held.find(prompt => prompt.includes(mark))
  const state = !last ? 'new' : last.includes(`${mark}${version})`) ? 'held' : 'changed'
  const label = `${title} ${mark}${version})` + (state === 'changed' ? ', changed since you last read it. Use this text, not the earlier one.' : '')
  return { id, title, state, label, body }
}

const textLines = (text: string | null | undefined): string[] => (text?.trim() ? [indent(text)] : [])
const unread = (piece: Piece) => piece.state !== 'held'
const listed = (piece: Piece) => `- ${piece.label}` + (piece.body ? `\n${piece.body}` : '')

function list(heading: string, pieces: Piece[]): string | null {
  const shown = pieces.filter(unread)
  return shown.length ? [heading, ...shown.map(listed)].join('\n') : null
}

function contextParts({ issue, project, sources, attached, held, resuming, retry }: PromptInput) {
  const piece = versioned(resuming ? held : [])
  const item = (i: PromptIssue) => piece(i.id, `${i.id}: ${i.title}`, textLines(i.description))
  const work = issue && item(issue)
  const about = project && piece(`project ${project.id}`, `Project: ${project.name}` + (project.client ? ` (client: ${project.client})` : ''), textLines(project.description))
  const notes = project ? project.notes.map(note => piece(`project ${project.id}/${note.name}`, note.name, note.lines)) : []
  const documents = sources.documents.map(d => piece(d.id, d.title, d.lines))
  const issues = sources.issues.map(item)
  const again = [work, about, ...notes, ...documents, ...issues].filter(p => p !== null).filter(p => !unread(p) && (retry || attached.includes(p.id)))
  return {
    work: work && unread(work) ? [work.label, issue?.description?.trim()].filter(Boolean).join('\n\n') : null,
    project: [
      about && unread(about) && [about.label, project?.description?.trim()].filter(Boolean).join('\n'),
      list('Project documents you may use. Their text is below; the files are not in this folder.', notes),
    ].filter(Boolean).join('\n'),
    sources: [
      list('Documents to use. Their text is below; they are not in this folder.', documents),
      list('Work items to use:', issues),
      again.length > 0 && ['Also use these. They have not changed, and their text is earlier in this conversation:', ...again.map(p => `- ${p.title}`)].join('\n'),
    ].filter(Boolean).join('\n'),
  }
}

export const EARLIER_CHARS = 24_000
export const MESSAGE_CHARS = 4_000

function earlierPart(messages: readonly PromptMessage[]): string | null {
  if (!messages.length) return null
  const kept: string[] = []
  let left = EARLIER_CHARS
  for (const { from, text } of messages.toReversed()) {
    const trimmed = text.trim()
    const cut = trimmed.length > MESSAGE_CHARS ? `${trimmed.slice(0, MESSAGE_CHARS)} […]` : trimmed
    const line = `${from === 'person' ? 'Person' : 'You'}: ${indent(cut)}`
    if (line.length > left) break
    left -= line.length
    kept.unshift(line)
  }
  const missing = messages.length - kept.length
  return [
    'This conversation so far, oldest first. The request to answer now comes after it.',
    missing > 0 && `(${missing} older ${missing === 1 ? 'message is' : 'messages are'} left out.)`,
    ...kept,
  ].filter(Boolean).join('\n')
}

export const PROMPT_BREAK = '\n\n---\n\n'

export function buildPrompt(input: PromptInput): string {
  const { work, project, sources } = contextParts(input)
  const followUp = input.resuming && !input.retry
  const head = [...rules(input.noWeb), input.instructions?.trim(), filesLine(input.files, input.earlierFiles, followUp), input.retry && RETRY].filter(Boolean).join('\n')
  const request = [
    work,
    !followUp && input.document && `Document: ${input.document.title} (${input.document.kind === 'deck' ? 'a slide deck' : 'a document'} in Legan, id ${input.document.id})`,
    project,
    sources,
    input.context && !(followUp && input.held.some(prompt => prompt.includes(input.context ?? ''))) && input.context,
    !input.resuming && earlierPart(input.earlier),
    input.message.trim(),
  ]
  return head + PROMPT_BREAK + request.filter(Boolean).join('\n\n')
}
