import type { DocumentTemplate } from '../../../../../shared/index.ts'
import { MEMO_WORDS } from './documentLanguage.ts'
import type { DocumentLanguage } from './documentLanguage.ts'
import { layoutOf, mm } from './pageLook.ts'
import type { PageSetup, TextStyle } from './pageLook.ts'

export type GridLine = { text: string; style: TextStyle; rule?: number; id?: 'title' }
export type Grid = { widths: number[]; cells: GridLine[][]; above?: number; after?: number }

export const GRID_INSET = 5.4

type LineOptions = Partial<TextStyle> & Pick<GridLine, 'rule' | 'id'>
type Letter = { before: Grid[]; after: Grid[]; titled: boolean }

export function longVietnameseDate(value: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim())
  if (!m) return value
  const month = Number(m[2])
  return `ngày ${m[1]!.padStart(2, '0')} tháng ${month < 3 ? String(month).padStart(2, '0') : month} năm ${m[3]}`
}

const LEFT_SHARE = 0.42

const placeAndDate = (place: string, date: string): string => [place.trim(), longVietnameseDate(date).trim()].filter(Boolean).join(', ')

const aboutLine = (subject: string): string => (!subject.trim() || /^(?:v\/v|về việc)(?!\p{L})/iu.test(subject.trim()) ? subject.trim() : `V/v ${subject.trim()}`)

export function letterhead(setup: PageSetup, { template, title, language, fields = {}, guidelines = [] }: {
  template: Pick<DocumentTemplate, 'id' | 'layout' | 'format'>
  title: string
  language: DocumentLanguage
  fields?: Record<string, string> | undefined
  guidelines?: readonly string[] | undefined
}): Letter {
  const { size } = template.format, width = setup.column
  const f = (id: string) => fields[id] ?? ''
  const lines = (id: string) => f(id).split('\n').map(part => part.trim()).filter(Boolean)
  const line = (text: string, { rule, id, size: own = size, ...style }: LineOptions = {}): GridLine => ({ text, style: setup.plain(own, style), ...(rule ? { rule } : {}), ...(id ? { id } : {}) })
  const stack = (...lines: GridLine[]): Grid[] => lines.map(({ style: { before, after, ...style }, ...line }) => (
    { widths: [width], cells: [[{ ...line, style: { ...style, before: 0, after: 0 } }]], above: before, after }))
  const columns = (share: number, left: GridLine[], right: GridLine[]): Grid => ({ widths: [width * share, width * (1 - share)], cells: [left, right] })
  const memo = (rows: [string, string][]): Grid[] => rows.map(([label, value]) => ({ widths: [mm(28), width - mm(28)], cells: [[line(label, { bold: true, after: 4 })], [line(value, { after: 4 })]] }))
  const words = MEMO_WORDS[language]
  const center = { align: 'center' } as const
  switch (layoutOf(template)) {
    case 'cong-van': {
      const to = lines('recipient')
      return {
        titled: false,
        before: [
          columns(LEFT_SHARE, [
            ...(f('parentOrg') ? [line(f('parentOrg'), { ...center, size: 13, caps: true })] : []),
            line(f('org'), { ...center, size: 13, bold: true, caps: true }),
            line('', f('parentOrg').trim() || f('org').trim() ? { rule: 0.4 } : {}),
            line(`Số: ${f('number')}`, { ...center, size: 13, before: 6 }),
            line(aboutLine(f('subject')), { ...center, size: 12, before: 6 }),
          ], [
            line('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { ...center, size: 12, bold: true }),
            line('Độc lập - Tự do - Hạnh phúc', { ...center, size: 13, bold: true }),
            line('', { rule: 0.55 }),
            line(placeAndDate(f('place'), f('date')), { ...center, size: 13, italic: true, before: 6 }),
          ]),
          ...(to.length > 1
            ? stack(line('Kính gửi:', { ...center, before: 12 }), ...to.map(name => line(`- ${name};`, center)))
            : stack(line(`Kính gửi: ${to[0] ?? ''}`, { ...center, before: 12, after: 12 }))),
        ],
        after: [columns(0.45, [
          ...(lines('cc').length ? [line('Nơi nhận:', { size: 12, bold: true, italic: true, before: 6 })] : []),
          ...lines('cc').map(name => line(`- ${name}`, { size: 11 })),
        ], [
          line(f('signerTitle'), { ...center, size: 14, bold: true, caps: true, before: 6 }),
          line('', { after: 60 }),
          line(f('signer'), { ...center, size: 14, bold: true }),
        ])],
      }
    }
    case 'legal-memo':
      return {
        titled: false, after: [],
        before: [
          ...stack(line(words.legalMemo, { ...center, size: size + 2, bold: true, after: 6 }),
            ...(guidelines.includes('confidential') ? [line(words.confidential, { ...center, italic: true, after: 12 })] : [])),
          ...memo([[words.to, f('to')], [words.from, f('from')], [words.date, f('date')], [words.about, f('re')]]),
          ...stack(line('', { rule: 1, after: 12 })),
        ],
      }
    case 'consulting-memo':
      return {
        titled: true, after: [],
        before: [
          ...stack(line(words.memo, { size: size - 1, bold: true, after: 3 }), line(title, { id: 'title', size: size + 5, bold: true, after: 10 })),
          ...memo([[words.to, f('to')], [words.from, f('from')], [words.date, f('date')]]),
          ...stack(line('', { rule: 1, after: 10 })),
        ],
      }
    default:
      return { titled: true, before: [...stack(line(title, { id: 'title', size: size + 7, bold: true, after: 12 }))], after: [] }
  }
}
