import { cut } from '../../platform/index.ts'
import type { BroughtPart, Progress } from './fromRuns.ts'
import type { What } from './decide.ts'
import { shownQuestion } from './questions.ts'

export const EACH_CHARS = 8_000
export const ALL_CHARS = 24_000
export const MOST_FILES = 20

export type Part = { name: string; title: string; isOwnTitle: boolean; what: What; run: Pick<Progress, 'text' | 'question' | 'error' | 'reason' | 'resetsAt' | 'waits' | 'isClean' | 'files'>; stoppedBy: 'main_agent' | 'person' | 'with_main' | null; asksPerson: boolean; hears: 'words' | 'later' | 'never' }

const WITH_WORDS: ReadonlySet<What> = new Set(['done', 'failed', 'asks'])
export const hasWords = (what: What): boolean => WITH_WORDS.has(what)

const timeOf = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`

const says = ({ what, run, stoppedBy, asksPerson }: Part): string => {
  switch (what) {
    case 'done': return 'is done.'
    case 'failed': return run.reason === 'plan_limit' ? `ended, because its AI reached its plan limit${run.resetsAt ? `. It can go on at ${timeOf(run.resetsAt)}` : ''}. You can give the work to another AI.` : 'failed.'
    case 'stopped': return stoppedBy === 'with_main' ? 'was stopped together with this chat.' : 'was stopped by the person.'
    case 'lost': return 'has lost contact with its computer. It has not failed: it may go on when the computer is back. You can wait, or start the work again elsewhere.'
    case 'asks': return asksPerson ? 'asks something that only the person can answer. The person sees the question.' : 'asks something. Answer with message_chat if the person already said it here or it is in your files. If you can’t, end your turn, and the person gets the question.'
    case 'cant_start': return `can’t start yet. ${run.waits ?? 'Its computer or its AI isn’t ready.'} You can wait, or start the work again with another AI or computer.`
    case 'full': return 'has waited for a free place on its computer for 10 minutes. It starts by itself when there is one. You can also start the work again on another computer.'
  }
}

type Titled = Pick<Part, 'name' | 'title' | 'isOwnTitle'>
const oneLine = (title: string): string => title.replace(/\s+/g, ' ').trim()
const labelOf = ({ name, title, isOwnTitle }: Titled): string => (isOwnTitle ? `${name} “${oneLine(title)}”` : name)
const titleOf = ({ title, isOwnTitle }: Titled): string | null => (isOwnTitle ? null : `Its title: ${oneLine(title)}`)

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

export function partsOf(parts: readonly Part[]): BroughtPart[] {
  const words = parts.map(part => (part.hears === 'words' ? wordsOf(part) : ''))
  const room = shares(words.map(text => text.length))
  return parts.map((part, i) => {
    const text = words[i]!
    const isCut = text.length > room[i]!
    const files = part.hears === 'words' ? part.run.files.length : 0
    const line = [
      `${labelOf(part)} ${says(part)}`,
      part.hears === 'later' && 'Its words hold text from someone else, and this turn may use the web, so they are not here. Legan starts another turn with them after this one.',
      part.hears === 'never' && 'Its words hold text from someone else, and the AI of this chat can’t read such text. The person can read them in the chat of that sub-agent.',
      files > 0 && `Files it made are in the folder “${part.name}”${files > MOST_FILES ? ', only the first of them' : ''}.`,
      text && WORDS[part.what],
      isCut && `(Cut, because it is long. Read the rest with read_chat and the name ${part.name}.)`,
    ].filter(Boolean).join(' ')
    return { says: line, words: [titleOf(part), text && cut(text, room[i]!)].filter(Boolean).join('\n') || null }
  })
}

export const wakeMessage = (parts: readonly { what: What }[]): string => {
  const over = parts.every(({ what }) => what === 'done' || what === 'stopped')
  return over
    ? 'Your sub-agents are done. Go on with the person’s last request, with what they found.'
    : 'Something happened with your sub-agents. Look at it, and go on with the person’s last request.'
}
