export type DocumentLanguage = 'vi' | 'en'

type MemoWords = { memo: string; legalMemo: string; confidential: string; to: string; from: string; date: string; about: string }
export const MEMO_WORDS: Readonly<Record<DocumentLanguage, MemoWords>> = {
  vi: { memo: 'GHI NHỚ', legalMemo: 'BẢN GHI NHỚ PHÁP LÝ', confidential: 'Bảo mật, đặc quyền luật sư và khách hàng', to: 'Gửi:', from: 'Từ:', date: 'Ngày:', about: 'V/v:' },
  en: { memo: 'MEMO', legalMemo: 'LEGAL MEMO', confidential: 'Privileged and confidential', to: 'To:', from: 'From:', date: 'Date:', about: 'Re:' },
}
export const TAKEAWAY: Readonly<Record<DocumentLanguage, string>> = { vi: 'ĐIỂM CHÍNH', en: 'KEY TAKEAWAY' }
export const CONTINUED: Readonly<Record<DocumentLanguage, string>> = { vi: ' (tiếp theo)', en: ' (continued)' }

export const withoutContinued = (title: string): string => {
  const end = Object.values(CONTINUED).find(words => title.endsWith(words))
  return end ? title.slice(0, -end.length) : title
}

type Text = string | null | undefined
type Written = { id?: string; type?: string | undefined; text?: Text; rows?: readonly (readonly Text[])[] | undefined }
type WrittenSlide = {
  id?: string
  title?: Text
  body?: Text
  source?: Text
  chart?: { label?: Text; series?: readonly { label?: Text }[] | undefined } | null | undefined
  columns?: readonly { heading?: Text; text?: Text }[] | null | undefined
  table?: { columns?: readonly Text[] | undefined; rows?: readonly (readonly Text[])[] | undefined } | null | undefined
}

const ENOUGH = 2_000
const PIECE = 20_000
const MOST = 200_000
const SHARE = 0.3
const NAMES: ReadonlySet<string> = new Set(['Untitled', 'Untitled deck'])
const PART = /\S+/g
const ADDRESS = /@|https?:\/\/|www\./
const PILED_MARKS = /\p{M}(?<=\p{M}{31})/gu
const WORD = /[\p{L}\p{N}]+/gu
const NOT_A_WORD = /\p{N}|^.$/u
const MARKED = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/
const ONLY_VIETNAMESE = /[ăđơưảạằắẳẵặầấẩẫậẻẽẹềếểễệỉịỏọồốổỗộờớởỡợủụừứửữựỳỷỹỵ]/
const SYLLABLE = /^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdđghklmnpqrstvx])?[aăâeêioôơuưyàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]{1,3}(?:ch|ng|nh|[cmnpt])?$/

const isVietnamese = (word: string): boolean => MARKED.test(word) && SYLLABLE.test(word)

function* wordsOf(texts: Iterable<Text>): Generator<string> {
  let words = ENOUGH
  let room = MOST
  for (const text of texts) {
    const piece = text?.slice(0, Math.min(PIECE, room)) ?? ''
    room -= piece.length
    if (NAMES.has(piece.trim())) continue
    for (const [part] of piece.replace(PILED_MARKS, '').normalize('NFC').matchAll(PART)) {
      if (ADDRESS.test(part)) continue
      for (const [word] of part.matchAll(WORD)) {
        if (NOT_A_WORD.test(word)) continue
        yield word
        if (!--words) return
      }
    }
    if (!room) return
  }
}

function languageIn(texts: Iterable<Text>): DocumentLanguage | null {
  const count = { plain: 0, plainVietnamese: 0, all: 0, allVietnamese: 0 }
  let sure = false
  let foreign = false
  for (const word of wordsOf(texts)) {
    const lower = word.toLowerCase()
    const own = isVietnamese(lower) ? 1 : 0
    if (own) sure ||= ONLY_VIETNAMESE.test(lower)
    else foreign ||= /[^a-z]/.test(lower)
    count.all++
    count.allVietnamese += own
    if (word[0] !== lower[0]) continue
    count.plain++
    count.plainVietnamese += own
  }
  if (!count.all) return null
  if (foreign && !sure) return 'en'
  return (count.plain ? count.plainVietnamese / count.plain : count.allVietnamese / count.all) >= SHARE ? 'vi' : 'en'
}

function* textsOf(body: readonly Written[]): Generator<Text> {
  for (const block of body) {
    if (block.type === 'code') continue
    yield block.text
    for (const row of block.rows ?? []) yield* row
  }
}

function* textsOn(slides: readonly WrittenSlide[]): Generator<Text> {
  for (const { title, body, source, chart, columns, table } of slides) {
    yield* [title, body, source, chart?.label]
    for (const point of chart?.series ?? []) yield point.label
    for (const column of columns ?? []) yield* [column.heading, column.text]
    yield* table?.columns ?? []
    for (const row of table?.rows ?? []) yield* row
  }
}

function* together(...parts: readonly Iterable<Text>[]): Generator<Text> {
  for (const part of parts) yield* part
}

export function documentLanguage({ layout, title, body, fields }: { layout?: string | null | undefined; title?: Text; body?: readonly Written[] | null | undefined; fields?: Readonly<Record<string, Text>> | null | undefined }): DocumentLanguage {
  if (layout === 'cong-van') return 'vi'
  return languageIn(together([title, layout === 'legal-memo' ? fields?.['re'] : null], textsOf(body ?? []))) ?? languageIn(Object.values(fields ?? {})) ?? 'vi'
}

export const deckLanguage = (slides: readonly WrittenSlide[]): DocumentLanguage => languageIn(textsOn(slides)) ?? 'vi'
