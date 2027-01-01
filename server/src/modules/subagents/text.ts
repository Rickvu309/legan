import { cut, type RunId } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { oneLine, quoted } from './names.ts'
import { whyEnded } from './whyEnded.ts'

type Chats = RunsHandle['search']
type WordsIn = Chats['wordsIn']
export type Glance = Awaited<ReturnType<Chats['glance']>>[number]
export type Reading = NonNullable<Awaited<ReturnType<Chats['read']>>>
type Told = NonNullable<Glance['last']>
type Turn = Reading['turns'][number]
type State = Glance['state']

const BEFORE = 80

const STATES: Record<State, string> = {
  queued: 'waits to start', running: 'is working', stopping: 'is stopping', waiting_input: 'waits for an answer of the person', done: 'done', failed: 'failed', stopped: 'stopped', lost: 'lost contact with its computer',
}

export const timeOf = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`

type Hits = ReturnType<WordsIn>

export function hitsIn(text: string, words: string, wordsIn: WordsIn): Hits {
  const wanted = new Set(wordsIn(words).map(found => found.word))
  return wanted.size ? wordsIn(text).filter(found => wanted.has(found.word)) : []
}

function startAt(text: string, hits: Hits, size: number): number {
  const count = new Map<string, number>()
  let best = { from: 0, words: 0 }
  let last = 0
  for (const first of hits) {
    for (let next = hits[last]; next && next.at < first.at + size - BEFORE; next = hits[++last]) count.set(next.word, (count.get(next.word) ?? 0) + 1)
    if (count.size > best.words) best = { from: first.at, words: count.size }
    const left = (count.get(first.word) ?? 1) - 1
    if (left) count.set(first.word, left)
    else count.delete(first.word)
  }
  const start = best.from > BEFORE ? text.indexOf(' ', best.from - BEFORE) + 1 || best.from : 0
  return Math.min(start, best.from)
}

export function around(text: string, hits: Hits, size: number): string {
  const from = startAt(text, hits, size)
  return `${from ? '… ' : ''}${short(text.slice(from), size)}`
}

export function short(text: string, size: number): string {
  const kept = cut(text, size)
  return kept.length < text.length ? `${kept} …` : text
}

type Names = (agent: string) => string

export const titleLine = (title: string | null): string => quoted(title || 'Untitled')

export const headOf = ({ title, agent, at, state }: Pick<Glance, 'title' | 'agent' | 'at' | 'state'>, name: string, nameOf: Names, showsTitle: boolean): string =>
  [name, title === null ? 'title not shown, because something in it is deleted or closed to Legan' : showsTitle && titleLine(title), nameOf(agent), timeOf(at), STATES[state]].filter(Boolean).join(' · ')

type Written = Pick<Reading['turns'][number], 'writer' | 'quotes'>

const WHILE = 'Written while it worked, by'

const writerName = ({ writer }: Pick<Written, 'writer'>): string => {
  switch (writer?.by) {
    case undefined: return 'the person'
    case 'agent': return `an AI agent in ${writer.chat}, not the person`
    case 'connection': return 'an AI agent that the person connected to Legan, not the person'
    case 'legan': return 'Legan itself, not the person'
  }
}

const by = (said: Written): string => `by ${writerName(said)}${said.quotes ? ', with text from someone else in it' : ''}`

const noAnswer = ({ state, agent, reason, resetsAt }: Pick<Told, 'state' | 'agent' | 'reason' | 'resetsAt'>, nameOf: Names): string => state === 'failed' ? `(no answer, it ${whyEnded({ reason, resetsAt })})` : `(${state === 'running' ? `${nameOf(agent)} is working on it, no answer yet` : state === 'queued' ? 'waits to start, no answer yet' : `${STATES[state]}, no answer`})`

export function foundText({ hit, last, earlier }: Pick<Glance, 'hit' | 'last' | 'earlier'>, words: string, wordsIn: WordsIn, nameOf: Names): string {
  const answer = oneLine(hit?.answer ?? '')
  const messages = hit ? [hit, ...hit.later.map(one => ({ ...one, quotes: false }))].map(one => ({ ...one, message: oneLine(one.message) })) : []
  const found = messages.map(one => ({ one, hits: hitsIn(one.message, words, wordsIn) })).reduce<{ one: Written & { message: string }; hits: Hits } | null>((best, next) => (best && kinds(best.hits) >= kinds(next.hits) ? best : next), null)
  const [inQuestion, inAnswer] = [found?.hits ?? [], hitsIn(answer, words, wordsIn)]
  const inMessage = kinds(inQuestion) >= kinds(inAnswer)
  const answered = (said: Told, name: string) => (said.answer ? `${name}: ${short(oneLine(said.answer), 400)}` : noAnswer(said, nameOf))
  const line = (message: string) => short(oneLine(message), hit ? 200 : 300)
  const asked = (said: Told, name: string) => [said.message && `${name}, ${by(said)}: ${line(said.message)}`, ...said.later.slice(-1).map(one => `${WHILE} ${writerName(one)}: ${line(one.message)}`)].filter(Boolean).join('\n')
  return [
    hit && !inMessage && `Match in an answer: ${around(answer, inAnswer, 500)}`,
    ...(hit && found && inMessage ? [`Match in a message ${by(found.one)}: ${around(found.one.message, inQuestion, 500)}`, answered(hit, 'Answer to it')] : []),
    ...(last && last.runId !== hit?.runId ? [asked(last, 'Last message'), answered(last, 'Last answer')] : []),
    ...(earlier && earlier.runId !== hit?.runId ? [asked(earlier, 'Earlier message'), answered(earlier, 'Answer to it')] : []),
  ].filter(Boolean).join('\n')
}

const kinds = (hits: Hits): number => new Set(hits.map(hit => hit.word)).size

export const hasSome = (text: string, words: string, wordsIn: WordsIn): boolean => hitsIn(text, words, wordsIn).length > 0

export function namedText({ last, earlier }: Pick<Glance, 'last' | 'earlier'>, nameOf: Names): { text: string; isCut: boolean } {
  let isCut = false
  const part = (text: string, size: number) => {
    const kept = short(text, size)
    isCut ||= kept !== text
    return kept
  }
  const both = (said: Told | null, message: string, answer: string) => (said ? [
    said.message && `${message} there, ${by(said)}:\n${part(said.message, 2000)}`,
    ...said.later.slice(-1).map(one => `${WHILE} ${writerName(one)}:\n${part(one.message, 2000)}`),
    said.answer ? `${answer}:\n${part(said.answer, 6000)}` : noAnswer(said, nameOf),
  ] : [])
  isCut = [last, earlier].some(said => (said?.later.length ?? 0) > 1)
  const text = [...both(last, 'Last message', 'Last answer there'), ...both(earlier, 'Earlier message', 'Answer to it')].filter(Boolean).join('\n')
  return { text, isCut }
}

const FILES = 10

const madeText = (files: readonly string[]): string => {
  const names = files.slice(0, FILES).map(name => quoted(name, 120)).join(', ')
  return names && `Files it made: ${names}${files.length > FILES ? ` and ${files.length - FILES} more` : ''}`
}

const SHOWN_OF_TURN = 12_000
const BEFORE_WORDS = 1000
const FOOT = 300

const safe = (text: string, at: number): number => (at > 0 ? cut(text, at).length : 0)

export function readText({ turns, total, isBack }: Pick<Reading, 'turns' | 'total' | 'isBack'>, { words, from, room }: { words?: string | undefined; from?: number | undefined; room: number }, nameOf: Names, wordsIn: WordsIn): { text: string; foot: string; texts: RunId[] } {
  const whole = ({ agent, state, reason, resetsAt, message, later, answer, ...said }: Turn) =>
    [message && `Message ${by(said)}: ${message}`, ...later.map(one => `${WHILE} ${writerName(one)}: ${one.message}`), answer ? `${nameOf(agent)}: ${answer}` : noAnswer({ agent, state, reason, resetsAt }, nameOf), madeText(said.files)].filter(Boolean).join('\n\n')
  const start = (text: string) => (from !== undefined ? safe(text, from) : words && text.length > SHOWN_OF_TURN ? safe(text, startAt(text, hitsIn(text, words, wordsIn), SHOWN_OF_TURN / 2) - BEFORE_WORDS) : 0)
  const shown = turns.map((turn, i) => {
    const { number, at, leftOut } = turn
    if (leftOut) return { turn, text: `[${number}] Left out: something it was based on is deleted or closed to Legan.`, goesOn: '' }
    const text = whole(turn)
    const first = i || isBack ? 0 : start(text)
    const part = cut(text.slice(first), SHOWN_OF_TURN)
    const end = first + part.length
    const about = part.length < text.length ? ` (${first < text.length ? `characters ${first} to ${end} of` : 'nothing is left from there, it has only'} ${text.length})` : ''
    return { turn, text: `[${number}] ${timeOf(at)}${about}\n${part}`, goesOn: end < text.length ? `Turn ${number} goes on: use turn ${number} with from ${end}. ` : '' }
  })
  let left = room - FOOT
  const kept = (isBack ? shown.toReversed() : shown).filter((one, i) => {
    left -= left < 0 ? 0 : one.text.length + one.goesOn.length + 2
    return left >= 0 || !i
  })
  if (isBack) kept.reverse()
  const [first, last] = [kept[0]?.turn.number, kept.at(-1)?.turn.number]
  if (!first || !last) return { text: '', foot: `This chat has ${total} turns.`, texts: [] }
  const more = [first > 1 && `earlier: use before ${first}`, last < total && `later: use turn ${last + 1}`].filter(Boolean).join('; ')
  return {
    text: kept.map(one => one.text).join('\n\n'),
    foot: `${kept.map(one => one.goesOn).join('')}Turns ${first} to ${last} of ${total}.${more ? ` For more, ${more}.` : ''}`,
    texts: kept.flatMap(({ turn }) => (turn.leftOut ? [] : turn.runId)),
  }
}
