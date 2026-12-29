import { nfc } from '../../platform/whole.ts'

export type ShortReply = 'stop' | 'thanks' | 'how_far'

const STOP = ['stop', 'stop please', 'stop it', 'dừng', 'dừng lại', 'dung lai']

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
const STOPS = new Set(STOP)

export const wordsIn = (text: string): string[] => nfc(text).toLowerCase().split(/[\s,.!]+/).filter(Boolean)

export const isStopAlone = (text: string): boolean => STOPS.has(wordsIn(text).join(' '))

export function shortReply(text: string): ShortReply | null {
  if (isStopAlone(text)) return 'stop'
  return MEANT.get((nfc(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')) ?? null
}
