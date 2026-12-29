import { nfc } from '../../platform/whole.ts'
import { cut, shortened } from '../../platform/index.ts'
import { withoutAddresses } from './addresses.ts'

export const TITLE_CHARS = 120
const TITLE_ROOM = 1_000

export const tokens = (text: string): number => Math.ceil(Buffer.byteLength(text) / 3)

export const oneLine = (text: string): string => text.replace(/(?:(?!(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic}))[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s])+/gu, ' ').trim()

export const SUBJECT_CHARS = 150

const withoutCommands = (text: string): string => text.replace(/(?<![\p{L}\p{N}_])\/(?=\w)/gu, '∕')

const cleanTitle = (title: string): string => withoutCommands(oneLine(withoutAddresses(oneLine(title), () => false, '[link]')))

export function safeTitle(title: string): string {
  const all = title.trim()
  if (all.length <= TITLE_ROOM) return shortened(cleanTitle(all), TITLE_CHARS)
  const start = cut(all, TITLE_ROOM)
  const words = start.replace(/(?<!\S)\S+$/, '')
  return shortened(`${cleanTitle(words || start)}…`, TITLE_CHARS)
}

export type Item = { id: string | null; title: string; key?: string; hidden?: true }

export const lineOf = (item: Item): string => (item.id === null ? `“${safeTitle(item.title)}”` : `${item.id} ${safeTitle(item.title)}`.trim())

export const folded = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd')

export const firstWords = (text: string | null): string => shortened(oneLine(text ?? ''), 80)

export function fit(text: string, most: number): string {
  if (tokens(text) <= most) return text
  const ending = ' […]'
  let low = 0
  let high = text.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (tokens(text.slice(0, middle) + ending) <= most) low = middle
    else high = middle - 1
  }
  return cut(text, low) + ending
}

export function clockTime(at: Date, now: Date, zone: string | null): string {
  const today = now.getTime() - at.getTime() < 20 * 60 * 60_000
  const said = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', ...(!today && { day: 'numeric', month: 'short' }), timeZone: zone ?? 'UTC' }).format(at)
  return zone ? said : `${said} UTC`
}

export const NOTHING_STARTED = 'Nothing has started yet, because I still have a question.'

export function withNothingStarted(answer: string): string {
  if (answer.includes(NOTHING_STARTED)) return answer
  const text = answer.trimEnd()
  const start = text.lastIndexOf('\n') + 1
  const above = text.slice(0, start).trimEnd()
  return [above, NOTHING_STARTED, text.slice(start)].filter(Boolean).join('\n\n')
}

export const NOTHING_STOPPED = 'Nothing I can stop from here was running. Send /now to see all your work.'
export const CANT_SEND = 'I can’t send this here, because it may be about an issue that is private now. Open Legan to see it.'
export const QUESTION_DROPPED = 'I wanted to ask you something, but it may be about an issue that is private now, so I dropped the question. Open Legan to see it.'
export const QUESTION_CLOSED = 'This question is closed already, so nothing has changed.'
export const QUESTION_EXPIRED = 'This question ran out of time, so nothing has changed. Send a new message instead.'

const NO = /^(no|nope|no thanks?|no,? thank you|không|khong|ko|thôi|thoi|không cần)[\s.!]*$/iu
const YES = /^(yes|yes,? please|yep|yeah|ok|okay|sure|please do|có|co|vâng|vang|dạ|ừ|được)[\s.!]*$/iu

export function givenIn(text: string | null): 'yes' | 'no' | null {
  const said = text?.trim() ?? ''
  return NO.test(said) ? 'no' : YES.test(said) ? 'yes' : null
}

const ACTS = new Set(['do it', 'yes do it', 'go ahead'])
const LEAVES = new Set(['no thanks', 'not now', 'leave it', 'leave them', 'no leave it', 'no leave them', 'để sau', 'không cần đâu'])

export function decisionIn(text: string | null): 'yes' | 'no' | null {
  const said = nfc(text ?? '').toLowerCase().split(/[\s,.!]+/).filter(Boolean).join(' ')
  return ACTS.has(said) ? 'yes' : LEAVES.has(said) ? 'no' : givenIn(text)
}

const AGREES = /^(?:yes|yep|yeah|yup|ok|okay|sure|agreed|please do|do (?:it|that|so)|go ahead|go for it|sounds good|đồng ý|dong y|vâng|vang|dạ|ừ|ừm|được|duyệt|làm đi|sửa đi|có|co)(?![\p{L}\p{N}])/iu
const ONLY_AGREES = new Set(('yes yep yeah yup ok okay sure agreed please thanks thank you do it that this so go ahead for sounds good fine great perfect exactly just now all both them s with change cut fix make update edit apply the changes '
  + 'đồng ý dong y vâng vang dạ ừ ừm được duyệt có co làm sửa cắt đổi đi nhé nha ạ a rồi luôn ngay giúp cho em anh chị bạn mình tôi cảm ơn như vậy thế hết cả cứ triển khai theo đó đấy lam di').split(' '))
const MOST_WORDS_OF_YES = 8

const asSaid = (text: string): string => nfc(text.trim()).toLowerCase()

export const beginsWithYes = (text: string): boolean => AGREES.test(asSaid(text.replace(/^[^\p{L}\p{N}]+/u, '')))

export function onlyAgrees(text: string): boolean {
  const said = asSaid(text)
  const words = said.match(/[\p{L}\p{N}]+/gu) ?? []
  return AGREES.test(said) && !/[?？]/u.test(said) && words.length <= MOST_WORDS_OF_YES && words.every(word => ONLY_AGREES.has(word))
}

export const LINE_SIGN = /^\s*(?:#{1,6}\s+|>\s*|(?:[-*•]|\d{1,3}[.)])\s+)+/
const MARKED = /(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/g

export function firstLine(text: string): string {
  const [first = '', next = ''] = text.split('\n').map(line => line.replace(LINE_SIGN, '').replace(MARKED, '$2').trim()).filter(line => /[\p{L}\p{N}]/u.test(line))
  return first.endsWith(':') ? `${first} ${next}`.trim() : first
}

export const idsIn = (text: string): string[] => [...new Set((text.match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []).flatMap(token => {
  const plain = token.replace(/(?<![_-])[_-]+$/, '')
  return [token, plain, ...(/^[\p{L}\p{N}]+-\d+(?=[_-])/u.exec(plain) ?? [])]
}))].filter(id => /[\d-]/.test(id))
