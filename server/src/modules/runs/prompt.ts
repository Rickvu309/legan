import { createHash } from 'node:crypto'

export const QUESTION_PREFIX = 'LEGAN_QUESTION:'

export type PromptIssue = { id: string; title: string; description?: string | null }
export type PromptDocument = { id: string; title: string; kind: 'document' | 'deck' }
export type PromptProject = { name: string; client?: string | null; description?: string | null; notes: Array<{ name: string; lines: string[] }> }
export type PromptSources = { documents: Array<{ id: string; title: string; lines: string[] }>; issues: PromptIssue[] }

export type PromptInput = {
  issue: PromptIssue | null
  document: PromptDocument | null
  project: PromptProject | null
  sources: PromptSources
  attached: readonly string[]
  held: readonly string[]
  files: string[]
  message: string
  resuming: boolean
  retry?: boolean
  instructions?: string | null
}

const RULES = [
  'You are Legan, working in this folder on the person’s computer. Save every file you produce in this folder; Legan sends what you change back to the person.',
  'Write your final answer for the person in the language of their request. Do not mention this folder’s path.',
  `If you need information you cannot find in these files or on the web, do not guess. End your turn with one line that starts with ${QUESTION_PREFIX} followed by your question, and stop. The person’s answer comes back in this conversation.`,
]

const RETRY = 'An earlier attempt at this request did not finish. Files it saved may already be in this folder: check them, keep what is right and finish the work, rather than starting over.'

const indent = (text: string) => text.trim().replace(/\n/g, '\n  ')

const TEXT_COPY = /\.(docx|pptx|xlsx|pdf)\.txt$/i

function filesLine(files: string[], resuming: boolean): string | null {
  const copies = files.filter(f => TEXT_COPY.test(f) && files.includes(f.slice(0, -4)))
  const listed = `The files for this request are in this folder: ${files.join(', ')}.`
  if (copies.length) return `${listed}\nEach file ending in .txt next to a Word, PowerPoint, Excel or PDF file of the same name holds the text Legan read from it, with its page, slide or sheet row in brackets. Read that copy, not the original.`
  if (files.length) return listed
  return resuming ? null : 'The person gave you no files for this request.'
}

function projectPart(project: PromptProject | null): string | null {
  if (!project) return null
  return [
    `Project: ${project.name}` + (project.client ? ` (client: ${project.client})` : ''),
    project.description?.trim(),
    project.notes.length > 0 && 'Project documents you may use. Their text is below; the files are not in this folder.',
    ...project.notes.map(note => [`- ${note.name}`, ...note.lines.map(line => '  ' + line)].join('\n')),
  ]
    .filter(Boolean)
    .join('\n')
}

type Source = { id: string; title: string; state: 'new' | 'changed' | 'held'; text: string }

function sourceOf(id: string, title: string, lines: string[], held: readonly string[]): Source {
  const body = lines.map(line => '  ' + line).join('\n')
  const version = createHash('sha256').update(`${title}\n${body}`).digest('hex').slice(0, 12)
  const mark = `(id ${id}, version `
  const last = held.find(prompt => prompt.includes(mark))
  const state = !last ? 'new' : last.includes(`${mark}${version})`) ? 'held' : 'changed'
  const head = `- ${title} ${mark}${version})` + (state === 'changed' ? ', changed since you last read it. Use this text, not the earlier one.' : '')
  return { id, title, state, text: body ? `${head}\n${body}` : head }
}

const unread = (sources: Source[]) => sources.filter(s => s.state !== 'held').map(s => s.text)

function sourcesPart({ documents, issues }: PromptSources, attached: readonly string[], held: readonly string[]): string | null {
  const docs = documents.map(d => sourceOf(d.id, d.title, d.lines, held))
  const items = issues.map(i => sourceOf(i.id, `${i.id}: ${i.title}`, i.description?.trim() ? [indent(i.description)] : [], held))
  const again = [...docs, ...items].filter(s => s.state === 'held' && attached.includes(s.id))
  const parts = [
    unread(docs).length > 0 && 'Documents to use. Their text is below; they are not in this folder.',
    ...unread(docs),
    unread(items).length > 0 && 'Work items to use:',
    ...unread(items),
    again.length > 0 && 'Also use these. They have not changed, and their text is earlier in this conversation:',
    ...again.map(s => `- ${s.title}`),
  ].filter(Boolean)
  return parts.length ? parts.join('\n') : null
}

export function buildPrompt(input: PromptInput): string {
  const sources = sourcesPart(input.sources, input.attached, input.resuming ? input.held : [])
  const head = [...RULES, input.instructions?.trim(), filesLine(input.files, input.resuming && !input.retry), input.retry && RETRY].filter(Boolean).join('\n')
  const request = input.resuming && !input.retry
    ? [sources, input.message.trim()]
    : [
        input.issue && `${input.issue.id}: ${input.issue.title}`,
        input.issue?.description?.trim(),
        input.document && `Document: ${input.document.title} (${input.document.kind === 'deck' ? 'a slide deck' : 'a document'} in Legan, id ${input.document.id})`,
        projectPart(input.project),
        sources,
        input.message.trim(),
      ]
  return [head, '', '---', '', request.filter(Boolean).join('\n\n')].join('\n')
}
