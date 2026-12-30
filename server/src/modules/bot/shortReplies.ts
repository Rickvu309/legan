import { nfc } from '../../platform/whole.ts'

export type ShortReply = 'stop' | 'thanks' | 'how_far'

const STOP = new Set(['stop', 'dừng'])
const STOP_UNACCENTED = 'dung lai'
const BEFORE_STOP = new Set(['please', 'xin'])
const AFTER_STOP = new Set(['please', 'now', 'it', 'this', 'that', 'all', 'everything', 'work', 'đi', 'nhé', 'ngay', 'lại', 'hết'])
const MOST_AFTER_STOP = 3

const THANKS = [
  'thanks', 'thanks a lot', 'thanks so much', 'many thanks', 'thanks legan',
  'thank you', 'thank you so much', 'thank you very much', 'thank you legan',
  ...['cảm ơn', 'cám ơn', 'cam on'].flatMap(said => [said, `xin ${said}`, `${said} legan`]),
  ...['cảm ơn', 'cám ơn'].flatMap(said => [`${said} bạn`, `${said} bạn nhiều`, `${said} nhiều`, `${said} nhé`, `${said} nha`, `em ${said}`, `mình ${said}`]),
  'cam on ban', 'cam on ban nhieu', 'cam on nhieu', 'cam on nhe', 'cam on nha', 'em cam on', 'minh cam on',
]

const HOW_FAR = [
  'done yet', 'is it done', 'is it done yet', 'are you done', 'are you done yet', 'is it ready', 'is it ready yet',
  'how far', 'how far are you', 'how far is it', 'how is it going', 'any update', 'any updates', 'any news', 'when will it be done',
  'xong chưa', 'xong chưa bạn', 'xong chưa em', 'đã xong chưa', 'làm xong chưa', 'xong rồi chưa', 'khi nào xong', 'bao giờ xong', 'đến đâu rồi', 'tới đâu rồi', 'làm đến đâu rồi',
  'xong chua', 'xong chua ban', 'xong chua em', 'da xong chua', 'lam xong chua', 'xong roi chua', 'khi nao xong', 'bao gio xong', 'den dau roi', 'toi dau roi', 'lam den dau roi',
]

const MEANT = new Map<string, ShortReply>([...THANKS.map(said => [said, 'thanks'] as const), ...HOW_FAR.map(said => [said, 'how_far'] as const)])

const SLASH = /^\/(?=stop(?:\s|$))/iu

const meantAs = (text: string): ShortReply | null => MEANT.get((nfc(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')) ?? null

export const wordsIn = (text: string): string[] => nfc(text).toLowerCase().split(/[\s,.!]+/).filter(Boolean)

export const endsStop = (words: readonly string[]): boolean => words.length <= MOST_AFTER_STOP && words.every(word => AFTER_STOP.has(word))

const isThanks = (line: string): boolean => meantAs(line) === 'thanks'

export function isStopAlone(text: string): boolean {
  const lines = text.split('\n').filter(line => line.trim())
  while (lines.length > 1 && isThanks(lines.at(-1) ?? '')) lines.pop()
  const said = wordsIn(lines.join(' '))
  const [first = '', ...rest] = BEFORE_STOP.has(said[0] ?? '') ? said.slice(1) : said
  return (STOP.has(first) && endsStop(rest)) || [first, ...rest].join(' ') === STOP_UNACCENTED
}

export function shortReply(text: string): ShortReply | null {
  return isStopAlone(text.trim().replace(SLASH, '')) ? 'stop' : meantAs(text)
}
