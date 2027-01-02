import { folded, nfc } from '../../platform/whole.ts'
import { sentencesOf } from './sentences.ts'
import { firstLine, LINE_SIGN, NOTHING_STARTED, oneLine } from './words.ts'

const MOST_LINE_CHARS = 500
const wordSet = (words: string): ReadonlySet<string> => new Set(words.split(' '))

const NAMES_NOTHING = wordSet('is are does do did would will shall should can could may that this it these those them i you me we my your to with for be ok okay fine good right alright correct work works sound sounds want like go ahead proceed start begin continue the a so now then please think agree happy what how about and yes sure or not all both if one document doc file nhu vay the duoc khong on nhe nha co dong y ban anh chi em toi minh muon nen lam nay do no tiep tuc bat dau chua dung thi phai hay chu tai lieu mot s ll d re')
const POINTS = wordSet('it this that them these those no nay do')
const POINTS_IN_VIETNAMESE = wordSet('no nay do')

const MARKDOWN: readonly [RegExp, string][] = [[LINE_SIGN, ''], [/\[([^\]]+)\]\([^)]*\)/g, '$1'], [/`+|~~/g, ''], [/(?<![\p{L}\p{N}])[*_]+|[*_]+(?![\p{L}\p{N}])/gu, '']]
const CLEANED = /<<<|>>>|\[(?:link|mark)(?: removed)?\]/

const LEADS = [
  /^(?:(?:so|yes|ok|okay|sure|then|and),? )?(?:(?:should|shall|can|could|may) i|(?:do|would) you (?:want|like) me to|is it (?:ok|okay|fine) (?:if i|to)) (?:(?:go ahead and|now|then|just) )?/iu,
  /^i(?:[’']d| would| want to|[’']ll| will| can| plan to) (?:like to )?(?!not |never |rather )/iu,
]
const VIETNAMESE_LEAD = /^(?:(?:bạn|anh|chị|em) (?:có )?muốn |để )?(?:tôi|mình|em|legan) (?:có nên |có thể |sẽ |nên )?/iu
const ENGLISH_END = /,? (?:or not|for you)$/iu
const VIETNAMESE_END = /(?<! hay| hoặc),? (?:(?:(?:có )?được )?không|nhé|nha|chứ)(?: ạ)?$/iu
const SOFT_END = /,? (?:nhé|nha)(?: ạ)?$/iu

const wordsOf = (text: string): string[] => folded(text).match(/[\p{L}\p{N}]+/gu) ?? []
const upper = (text: string): string => text.replace(/^\p{Ll}/u, first => first.toUpperCase())

const isEmpty = (text: string): boolean => wordsOf(text).every(word => NAMES_NOTHING.has(word))

function withoutEmptyStart(text: string): string {
  let from = 0
  for (const [sentence] of text.matchAll(/[^.!?…]*[.!?…]+\s+(?=\S)/guy)) {
    if (!isEmpty(sentence)) break
    from += sentence.length
  }
  return text.slice(from)
}

function namesNothing(question: string): boolean {
  const words = wordsOf(question)
  const isNamed = (at: number) => at < words.length && !NAMES_NOTHING.has(words[at] ?? '')
  const named = words.flatMap((_, at) => (isNamed(at) ? [at] : []))
  return named.length <= 1 || named.every(at => POINTS.has(words[at + 1] ?? '') || (isNamed(at + 1) && POINTS_IN_VIETNAMESE.has(words[at + 2] ?? '')))
}

function asWork(question: string): string {
  const said = question.replace(/[?？\s]+$/u, '')
  for (const lead of LEADS) {
    const rest = said.replace(lead, '')
    if (rest !== said && rest) return upper(rest.replace(ENGLISH_END, ''))
  }
  const rest = said.replace(VIETNAMESE_LEAD, '')
  if (rest !== said && rest) return upper(rest.replace(VIETNAMESE_END, ''))
  return SOFT_END.test(said) ? upper(said.replace(SOFT_END, '')) : question
}

function split(proposal: string): { question: string; rest: string } {
  const text = nfc(proposal).trimEnd()
  const start = text.lastIndexOf('\n') + 1
  const line = text.slice(start)
  if (line.length > MOST_LINE_CHARS) return { question: '', rest: text }
  const flat = oneLine(MARKDOWN.reduce((said, [from, to]) => said.replace(from, to), line))
  const sentences = sentencesOf(flat).map(({ from, to }) => flat.slice(from, to).trim())
  const at = sentences.findLastIndex(sentence => /[?？]$/u.test(sentence))
  return at < 0 ? { question: '', rest: text } : { question: withoutEmptyStart(sentences[at] ?? ''), rest: `${text.slice(0, start)}${sentences.slice(0, at).join(' ')}` }
}

function firstNamed(text: string): string {
  const line = firstLine(text.split('\n').filter(said => /:\s*$/.test(said) || !isEmpty(said)).join('\n'))
  return line.endsWith(':') || isEmpty(line) ? '' : withoutEmptyStart(line)
}

export type AgreedTitle = { is: 'whole' | 'line'; text: string }

export function titleOfProposal(proposal: string, document: string, show: (text: string) => string): AgreedTitle | null {
  const { question, rest } = split(proposal.replace(NOTHING_STARTED, ''))
  const asked = show(question)
  const title: AgreedTitle = question && !namesNothing(asked) ? { is: 'whole', text: asWork(asked) } : document ? { is: 'whole', text: document } : { is: 'line', text: firstNamed(show(rest)) }
  return title.text && !CLEANED.test(title.text) ? title : null
}
