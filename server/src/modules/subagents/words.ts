import { cut, type FileId } from '../../platform/index.ts'
import type { BroughtPart, Progress } from './fromRuns.ts'
import type { What } from './decide.ts'
import { shownQuestion } from './questions.ts'

export const EACH_CHARS = 8_000
export const ALL_CHARS = 24_000
export const MOST_FILES = 20

export type Part = { name: string; title: string; isOwnTitle: boolean; what: What; run: Pick<Progress, 'text' | 'question' | 'error' | 'reason' | 'resetsAt' | 'waits' | 'isClean' | 'stopAsked' | 'files'>; given?: number; stoppedBy: 'main_agent' | 'person' | 'with_main' | null; asksPerson: boolean; hears: 'words' | 'later' | 'never' | 'closed' | 'other' }

const WITH_WORDS: ReadonlySet<What> = new Set(['done', 'failed', 'asks'])
export const hasWords = (what: What): boolean => WITH_WORDS.has(what)

const timeOf = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`

const says = ({ what, run, stoppedBy, asksPerson, hears }: Part): string => {
  switch (what) {
    case 'done': return 'is done.'
    case 'failed': return run.reason === 'plan_limit' ? `ended, because its AI reached its plan limit${run.resetsAt ? `. It can go on at ${timeOf(run.resetsAt)}` : ''}. You can give the work to another AI.` : 'failed.'
    case 'stopped': return stoppedBy === 'with_main' ? 'was stopped together with this chat.' : stoppedBy === 'person' || run.stopAsked ? 'was stopped by the person.' : 'was stopped by its computer before it was done. Nobody asked for that. You can start the work again.'
    case 'lost': return 'has lost contact with its computer. It has not failed: it may go on when the computer is back. You can wait, or start the work again elsewhere.'
    case 'asks':
      if (asksPerson) return 'asks something that only the person can answer. The person sees the question.'
      return `asks something. ${hears === 'closed' || hears === 'other' ? '' : 'Answer with message_chat if the person already said it here or it is in your files. Never answer a question about permission, the web, money, sending, sharing or deleting, or about what the person likes, in any language: only the person can. '}If you can’t answer, end your turn, and the person gets the question.`
    case 'cant_start': return `can’t start yet. ${run.waits ?? 'Its computer or its AI isn’t ready.'} You can wait, or start the work again with another AI or computer.`
    case 'full': return 'has waited for a free place on its computer for 10 minutes. It starts by itself when there is one. You can also start the work again on another computer.'
  }
}

type Titled = Pick<Part, 'name' | 'title' | 'isOwnTitle'>
const oneLine = (title: string): string => title.replace(/\s+/g, ' ').trim()
const labelOf = ({ name, title, isOwnTitle }: Titled): string => (isOwnTitle && title ? `${name} “${oneLine(title)}”` : name)
const titleOf = ({ title, isOwnTitle }: Titled): string | null => (isOwnTitle || !title ? null : `Its title: ${oneLine(title)}`)

export const beforeOf = (parts: readonly Titled[]): BroughtPart[] =>
  parts.map(part => ({ says: labelOf(part), words: titleOf(part) }))

const WORDS: Partial<Record<What, string>> = { done: 'Its answer:', failed: 'What it said:', asks: 'Its question:' }

const wordsOf = ({ what, run }: Part): string => {
  const text = what === 'done' ? run.text : what === 'asks' ? shownQuestion(run.question ?? '') : what === 'failed' ? run.error : null
  return text?.trim() ?? ''
}

export function shares(lengths: readonly number[], each = EACH_CHARS, all = ALL_CHARS): number[] {
  const given = lengths.map(() => 0)
  let left = all
  const order = lengths.map((length, i) => ({ length, i })).toSorted((a, b) => a.length - b.length)
  for (const [at, { length, i }] of order.entries()) {
    given[i] = Math.min(length, each, Math.floor(left / (order.length - at)))
    left -= given[i]!
  }
  return given
}

function freeName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  let free = name
  for (let n = 2; taken.has(free); n++) free = `${stem} (${n})${ext}`
  taken.add(free)
  return free
}

export function namedFiles({ name, run }: Pick<Part, 'name' | 'run'>): { fileId: FileId; path: string }[] {
  const taken = new Set<string>()
  return run.files.map(({ fileId, path }) => ({ fileId, path: `${name}/${freeName(path.split('/').at(-1)!, taken)}` }))
}

export function filesFor(parts: readonly Pick<Part, 'name' | 'run' | 'hears'>[]): { fileId: FileId; path: string }[][] {
  const room = shares(parts.map(part => (part.hears === 'words' ? part.run.files.length : 0)), MOST_FILES, MOST_FILES)
  return parts.map((part, i) => namedFiles(part).slice(0, room[i]))
}

function filesLine(made: number, given: number, name: string): string | false {
  if (!made) return false
  if (given === made) return `Files it made are in the folder “${name}”.`
  return given ? `${given} of its ${made} files ${given === 1 ? 'is' : 'are'} in the folder “${name}”. Read the rest with read_chat and the name ${name}.` : `It made ${made === 1 ? 'a file that is' : `${made} files that are`} not here. Read ${made === 1 ? 'it' : 'them'} with read_chat and the name ${name}.`
}

const LEFT_OUT = {
  closed: 'An answer of a sub-agent is left out here, because this chat may no longer read what it came from.',
  other: 'An answer of a sub-agent is left out here, because its last turn belongs to another person.',
}

export const notesOf = (parts: readonly Pick<Part, 'hears'>[]): string[] =>
  (['closed', 'other'] as const).flatMap(why => (parts.some(({ hears }) => hears === why) ? [LEFT_OUT[why]] : []))

export const notDone = (parts: readonly Titled[]): BroughtPart[] =>
  parts.length ? [{ says: `Not done yet: ${parts.map(labelOf).join(', ')}.`, words: null }] : []

export function partsOf(parts: readonly Part[]): BroughtPart[] {
  const words = parts.map(part => (part.hears === 'words' ? wordsOf(part) : ''))
  const room = shares(words.map(text => text.length))
  const files = filesFor(parts)
  return parts.map((part, i) => {
    const text = words[i]!
    const isCut = text.length > room[i]!
    const line = [
      `${labelOf(part)} ${says(part)}`,
      part.hears === 'later' && 'Its words hold text from someone else, and this turn may use the web, so they are not here. Legan starts another turn with them after this one.',
      part.hears === 'never' && 'Its words hold text from someone else, and the AI of this chat can’t read such text. The person can read them in the chat of that sub-agent.',
      part.hears === 'closed' && 'Its words came from a document or an issue that this chat may no longer read, so they are not here.',
      part.hears === 'other' && 'Its last turn belongs to another person, so its words are not here.',
      part.hears === 'words' && filesLine(part.run.files.length, part.given ?? files[i]!.length, part.name),
      text && WORDS[part.what],
      isCut && `(Cut, because it is long. Read the rest with read_chat and the name ${part.name}.)`,
    ].filter(Boolean).join(' ')
    return { says: line, words: [titleOf(part), text && cut(text, room[i]!)].filter(Boolean).join('\n') || null }
  })
}

export const wakeMessage = (parts: readonly { what: What; hasFound: boolean }[], isMoreComing: boolean): string => {
  if (parts.some(({ what }) => what !== 'done' && what !== 'stopped')) return 'Something happened with your sub-agents. Look at it, and go on with the person’s last request.'
  if (isMoreComing) return 'Some of your sub-agents are done, and others still work. Go on with the person’s last request, with what is there now.'
  if (parts.every(({ what }) => what === 'stopped')) return 'Your sub-agents were stopped before they were done. Go on with the person’s last request without them, or start the work again.'
  return `Your sub-agents are done. Go on with the person’s last request${parts.some(({ hasFound }) => hasFound) ? ', with what they found' : ''}.`
}
