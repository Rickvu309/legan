import { cut, type FileId, type RunId } from '../../platform/index.ts'
import type { BroughtPart, Progress } from './fromRuns.ts'
import type { What } from './decide.ts'
import { ASK_FOR_PART, SHORTENED } from './askText.ts'
import { shownQuestion } from './questions.ts'
import { withItsEnd } from './rounds.ts'
import { endInChat, endLine, GO_ON, isKnownEnd, PERSON_GOES_ON } from './whyEnded.ts'
import { buildSays } from './buildText.ts'
import { oneLine, quoted } from './names.ts'
import { isRefused, notAgain, refusedBecause, WAITS_FOR_OWN, workSays } from './workText.ts'

export const EACH_CHARS = 8_000
export const ALL_CHARS = 24_000
export const MOST_FILES = 20
const TASK_CHARS = 80

export type Part = { name: string; title: string; isOwnTitle: boolean; what: What; run: Pick<Progress, 'runId' | 'text' | 'question' | 'error' | 'reason' | 'resetsAt' | 'waits' | 'isClean' | 'stopAsked' | 'files' | 'state'>; given?: number; stoppedBy: 'main_agent' | 'person' | 'with_main' | null; asksPerson: boolean; hears: 'words' | 'later' | 'never' | 'closed' | 'other'; isAsked?: true; isWork?: true; isWish?: true; isBuild?: true; isReview?: true; wentOn?: true; isUnread?: true; isDeleted?: true; note?: string; tasks?: readonly string[]; maybeRead?: string; isEarlier?: true }

const WENT_ON = 'Its computer restarted once, and it went on by itself.'
const WITH_WORDS: ReadonlySet<What> = new Set(['done', 'failed', 'asks'])

const WITH_FILES: ReadonlySet<What> = new Set(['done', 'failed', 'stopped'])
type Made = { what: What; run: Pick<Progress, 'files' | 'reason'> }
const hasWords = ({ what, run }: Made): boolean => WITH_WORDS.has(what) && !(what === 'failed' && (isKnownEnd(run) || isRefused(run.reason)))
const filesOf = ({ what, run }: Made): Progress['files'] => (WITH_FILES.has(what) ? run.files : [])
export const bringsAny = (made: Made): boolean => hasWords(made) || filesOf(made).length > 0

const askSays = (what: What, run: Part['run'], isByPerson: boolean, isReview: boolean): string => {
  if (what === 'done') return isReview ? 'has sent its review.' : 'has answered your question.'
  if (what === 'failed' && isRefused(run.reason)) return `didn’t ${run.reason === 'chat_deleted' ? 'answer' : 'get'} your question, because ${refusedBecause(run.reason)}. ${notAgain(run.reason)}`
  if (what === 'failed') return isKnownEnd(run) ? `couldn’t answer. It ${endLine(run)}` : 'couldn’t answer.'
  if (what === 'stopped') return isByPerson ? 'was stopped by the person before it answered. Don’t write to it again now. A new message of the person opens the way again.' : 'was stopped before it answered.'
  return 'can’t answer yet, because its computer is busy or away. You can wait, or read that chat with read_chat.'
}

const isOutOfReach = ({ isBuild, what, hears, run }: Part): boolean => !!isBuild && (what === 'done' || what === 'failed') && (hears === 'closed' || (hears === 'words' && run.text === null && run.error === null))

const says = (part: Part): string => {
  const { name, what, run, stoppedBy, asksPerson, hears, isAsked, isWork, isWish, isBuild, isReview, isUnread, isDeleted } = part
  if (isBuild && what === 'done' && hears === 'words' && isOutOfReach(part)) return 'is built.'
  if (isBuild) return buildSays(what, run, stoppedBy !== 'with_main')
  if (isWish || isUnread || isDeleted) return run.waits ?? ''
  if (isWork) return workSays(name, what, run, endInChat(run))
  if (isAsked) return askSays(what, run, stoppedBy === 'person', !!isReview)
  const mayWrite = hears !== 'closed' && hears !== 'other'
  switch (what) {
    case 'done': return 'is done.'
    case 'failed': return hears === 'other' ? 'failed.' : endInChat(run, mayWrite)
    case 'stopped': return stoppedBy === 'with_main' ? 'was stopped together with this chat.' : stoppedBy === 'person' || run.stopAsked ? 'was stopped by the person.' : `was stopped by its computer before it was done. Nobody asked for that. ${mayWrite ? GO_ON : PERSON_GOES_ON}`
    case 'lost': return stoppedBy || run.stopAsked ? 'was stopped, and has lost contact with its computer. It doesn’t go on when the computer is back.' : 'has lost contact with its computer. It has not failed: it may go on when the computer is back. You can wait, or start the work again elsewhere, but then it may be done twice.'
    case 'asks':
      if (asksPerson) return 'asks something that only the person can answer. The person sees the question.'
      if (hears === 'later') return 'asks something.'
      return `asks something. ${hears !== 'words' ? '' : 'Answer with message_chat if the person already said it here or it is in your files. Never answer a question about permission, the web, money, sending, sharing or deleting, or about what the person likes, in any language: only the person can. '}If you can’t answer, end your turn, and the person gets the question.`
    case 'cant_start': return `can’t start yet. ${(hears !== 'other' && run.waits) || 'Its computer or its AI isn’t ready.'} You can wait, or start the work again with another AI or computer.`
    case 'full': return 'has waited for a free place on its computer for 10 minutes. It starts by itself when there is one. You can also start the work again on another computer.'
  }
}

type BroughtFile = { fileId: FileId; path: string; broughtBy: RunId }
type Titled = Pick<Part, 'name' | 'title' | 'isOwnTitle'> & { waitsForOwn?: true }
const labelOf = ({ name, title, isOwnTitle }: Titled): string => (isOwnTitle && title ? `${name} ${quoted(title)}` : name)
const titleOf = ({ title, isOwnTitle }: Titled): string | null => (isOwnTitle || !title ? null : `Its title: ${oneLine(title)}`)

export const beforeOf = (parts: readonly (Titled & { isBuild?: true })[]): BroughtPart[] =>
  parts.map(part => ({ ...(part.isBuild && { isBuild: true as const }), says: labelOf(part), words: titleOf(part) }))

const WORDS: Partial<Record<What, string>> = { done: 'Its answer:', failed: 'What it said:', asks: 'Its question:' }

const wordsOf = ({ what, run }: Part): string => {
  if (!hasWords({ what, run })) return ''
  const text = what === 'done' ? run.text : what === 'asks' ? shownQuestion(run.question ?? '') : run.error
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

function namedFiles({ name, what, run }: Pick<Part, 'name' | 'what' | 'run'>, most: number, taken: Set<string>): BroughtFile[] {
  return filesOf({ what, run }).slice(0, most).map(({ fileId, path, broughtBy }) => ({ fileId, path: `${name}/${freeName(path.split('/').at(-1)!, taken)}`, broughtBy: broughtBy ?? run.runId }))
}

export function filesFor(parts: readonly Pick<Part, 'name' | 'what' | 'run' | 'hears'>[]): BroughtFile[][] {
  const room = shares(parts.map(part => (part.hears === 'words' ? filesOf(part).length : 0)), MOST_FILES, MOST_FILES)
  const taken = new Map(parts.map(({ name }) => [name, new Set<string>()]))
  return parts.map((part, i) => namedFiles(part, room[i]!, taken.get(part.name)!))
}

function filesLine(made: number, given: number, name: string): string | false {
  if (!made) return false
  if (given === made) return `Files it made are in the folder ${quoted(name)}.`
  return given ? `${given} of its ${made} files ${given === 1 ? 'is' : 'are'} in the folder ${quoted(name)}. Read the rest with read_chat and the name ${name}.` : `It made ${made === 1 ? 'a file that is' : `${made} files that are`} not here. Read ${made === 1 ? 'it' : 'them'} with read_chat and the name ${name}.`
}

const LEFT_OUT = {
  closed: 'because this chat may no longer read what it came from.',
  other: 'because its last turn belongs to another person.',
}

export const notesOf = (parts: readonly Pick<Part, 'hears' | 'what' | 'run' | 'isAsked' | 'isBuild'>[]): string[] =>
  (['closed', 'other'] as const).flatMap(why => {
    const left = parts.filter(part => part.hears === why && !part.isAsked && !part.isBuild && bringsAny(part))
    const isAskLeft = parts.some(part => part.hears === why && part.isAsked && bringsAny(part))
    return [...(isAskLeft ? [`An answer of another chat is left out here, ${LEFT_OUT[why]}`] : []), ...[left.some(one => hasWords(one)) && 'An answer', left.some(one => !hasWords(one)) && 'A file'].flatMap(it => (it ? [`${it} of a sub-agent is left out here, ${LEFT_OUT[why]}`] : []))]
  })

export const notDone = (parts: readonly (Titled & { isBuild?: true })[]): BroughtPart[] =>
  parts.length ? [{ ...(parts.every(({ isBuild }) => isBuild) && { isBuild: true as const }), says: [`Not done yet: ${parts.map(labelOf).join(', ')}.`, ...parts.flatMap(part => (part.waitsForOwn ? [`${part.name}: ${WAITS_FOR_OWN}`] : []))].join(' '), words: null }] : []

export function partsOf(parts: readonly Part[]): BroughtPart[] {
  const words = parts.map(part => (part.hears === 'words' ? wordsOf(part) : ''))
  const room = shares(words.map(text => text.length))
  const files = filesFor(parts)
  return parts.map((part, i) => {
    const text = words[i]!
    const isCut = text.length > room[i]!
    const its = hasWords(part) ? 'Its words' : 'Its files'
    const line = [
      `${labelOf(part)} ${says(part)}`,
      part.tasks && WITH_FILES.has(part.what) && `This is the end of ${part.tasks.length === 1 ? 'this task' : 'these tasks'}: ${part.tasks.map(task => quoted(task, TASK_CHARS)).join(', ')}.`,
      part.isEarlier && 'This is from an earlier turn of it, not from its newest one.',
      part.wentOn && (part.what === 'done' || part.what === 'failed') && WENT_ON,
      (part.what === 'done' || part.what === 'failed' || part.what === 'stopped') && part.maybeRead,
      part.hears === 'words' && part.what === 'done' && part.note,
      part.hears === 'later' && `${its} hold text from someone else, and this turn may use the web, so they are not here. Legan starts another turn with them after this one.`,
      part.hears === 'never' && `${its} hold text from someone else, and the AI of this chat can’t read such text. The person can read them in ${part.isAsked ? 'that chat' : 'the chat of that sub-agent'}.`,
      isOutOfReach(part) && 'This chat can’t get what it brought.',
      part.hears === 'closed' && !part.isBuild && `${its} came from a document or an issue that this chat may no longer read, so they are not here.`,
      part.hears === 'other' && 'Its last turn belongs to another person, so its words are not here.',
      part.hears === 'words' && filesLine(filesOf(part).length, part.given ?? files[i]!.length, part.name),
      text && (part.isBuild ? 'What it brought:' : WORDS[part.what]),
      isCut && (part.isReview ? SHORTENED : part.isAsked && !part.isWork ? `(Cut, because it is long. ${ASK_FOR_PART})` : `(Cut, because it is long. Read the rest with read_chat and the name ${part.name}.)`),
    ].filter(Boolean).join(' ')
    return { ...(part.isAsked && { isAsked: true as const }), ...(part.isBuild && { isBuild: true as const }), says: line, words: [titleOf(part), text && (part.isReview ? withItsEnd : cut)(text, room[i]!)].filter(Boolean).join('\n') || null }
  })
}

export const wakeMessage = (parts: readonly { what: What; hasFound: boolean; isAsked?: boolean; isWork?: boolean; isWish?: boolean; isBuild?: boolean; isDeleted?: boolean }[], isMoreComing: boolean): string => {
  if (parts.every(({ isBuild }) => isBuild)) return parts.every(({ what }) => what === 'done')
    ? `The ${parts.length > 1 ? 'builds that you started are' : 'build that you started is'} done. Look at ${parts.length > 1 ? 'the results' : 'its result'}, and go on with the person’s last request.`
    : 'There is news about the builds that you started. Look at it, and go on with the person’s last request.'
  if (parts.every(({ isWish }) => isWish)) return 'The person answered your request about another chat. Look at it, and go on with the person’s last request.'
  const asked = parts.filter(({ isAsked }) => isAsked)
  if (asked.some(({ isWork }) => isWork)) {
    if (!parts.every(({ what, isWork }) => isWork && what === 'done')) return 'There is news from other chats that you wrote to. Look at it, and go on with the person’s last request.'
    return `${parts.length > 1 ? 'The work that you gave to other chats is' : 'The work that you gave to another chat is'} done. Go on with the person’s last request.`
  }
  if (asked.length && asked.length === parts.length) return asked.every(({ what }) => what === 'done')
    ? `${asked.length > 1 ? 'The chats that you asked have' : 'The chat that you asked has'} answered. Go on with the person’s last request.`
    : 'Something happened with a chat that you asked. Look at it, and go on with the person’s last request.'
  if (asked.length) return 'There is news from your sub-agents and from a chat that you asked. Look at it, and go on with the person’s last request.'
  if (parts.some(({ what }) => what !== 'done' && what !== 'stopped')) return 'Something happened with your sub-agents. Look at it, and go on with the person’s last request.'
  const deleted = parts.filter(one => one.isDeleted).length
  if (deleted) return `The person deleted ${deleted === 1 ? 'a sub-agent' : 'some sub-agents'} of yours. Look at what there is, and go on with the person’s last request.`
  if (isMoreComing) return 'Some of your sub-agents are done, and others still work. Go on with the person’s last request, with what is there now.'
  if (parts.every(({ what }) => what === 'stopped')) return 'Your sub-agents were stopped before they were done. Go on with the person’s last request without them, or start the work again.'
  return `Your sub-agents are done. Go on with the person’s last request${parts.some(({ hasFound }) => hasFound) ? ', with what they found' : ''}.`
}
