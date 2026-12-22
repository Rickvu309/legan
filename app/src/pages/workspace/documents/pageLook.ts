import type { DocumentTemplate, PageMargins, PageNumbering } from '../../../../../shared/index.ts'
import { HOUSE_LOOK, LAYOUT_NUMBERING } from './pageFormats.ts'

export type TextStyle = { size: number; line: number; before: number; after: number; bold?: boolean; italic?: boolean; caps?: boolean; indent?: number; right?: number; first?: number; align?: 'left' | 'justify' | 'center' | 'right'; font?: string; color?: string }
export type TextType = 'title' | 'opening' | 'h1' | 'h' | 'h3' | 'p' | 'li' | 'check' | 'quote' | 'callout' | 'code' | 'cell'

type PageColors = { body: string; title: string; caption: string; rule: string; hair: string; tableHead: { fill: string | null; text: string }; link: string; accent: string; panel: string }

export type PageLook = {
  width: number
  height: number
  margins: PageMargins
  font: string
  size: number
  line: number
  after: number
  indent: number
  align: 'left' | 'justify'
  title: number
  headings: readonly [number, number, number]
  headingColors: readonly [string, string, string]
  colors: PageColors
  bullet: string
  running: boolean
  number: { at: PageNumbering['place']; first: boolean; size: number; color: string; align: 'center' | 'right'; edge: number }
}

export const houseLook: PageLook = {
  ...HOUSE_LOOK, indent: 0, align: 'left', bullet: '•', running: true,
  colors: { ...HOUSE_LOOK.colors, hair: HOUSE_LOOK.colors.rule },
  number: { at: HOUSE_LOOK.pageNumber.place, first: HOUSE_LOOK.pageNumber.firstPage, size: HOUSE_LOOK.pageNumber.size, color: HOUSE_LOOK.pageNumber.color, align: 'right', edge: HOUSE_LOOK.margins.footer },
}

const BLACK = '000000'
const templateColors: PageColors = { body: BLACK, title: BLACK, caption: '4A4D52', rule: BLACK, hair: 'D5D8DC', tableHead: { fill: null, text: BLACK }, link: '1A6FB5', accent: BLACK, panel: 'F3F4F5' }
const numberings: Partial<Record<string, PageNumbering>> = LAYOUT_NUMBERING

export type LookTemplate = Pick<DocumentTemplate, 'id' | 'layout' | 'format'>
export const layoutOf = (template: LookTemplate) => template.layout || template.id

export function pageLook(template: LookTemplate | null | undefined): PageLook {
  if (!template) return houseLook
  const f = template.format
  const { place, firstPage } = numberings[layoutOf(template)] || LAYOUT_NUMBERING.plain
  const header = place === 'header'
  return {
    ...f, title: f.size + 7, headings: [f.size, f.size, f.size], headingColors: [BLACK, BLACK, BLACK], colors: templateColors, bullet: header ? '-' : '•', running: false,
    number: { at: place, first: firstPage, size: header ? f.size : f.size - 1, color: BLACK, align: 'center', edge: 10 },
  }
}

const SINGLE: Partial<Record<string, number>> = { Calibri: 1.2207, Cambria: 1.1724, 'Courier New': 1.1328 }
const single = (size: number, font: string) => size * (SINGLE[font] ?? 1.15)
export const mm = (v: number) => v * 72 / 25.4
export const px = (pt: number) => pt * 4 / 3
const hex = (color: string) => '#' + color

export function pageSetup(look: PageLook) {
  const { colors } = look
  const paper = {
    width: mm(look.width), height: mm(look.height), font: look.font,
    margins: { top: mm(look.margins.top), bottom: mm(look.margins.bottom), left: mm(look.margins.left), right: mm(look.margins.right) },
  }
  const plain = (size: number, extra: Partial<TextStyle> = {}): TextStyle => ({ size, line: single(size, extra.font ?? look.font), before: 0, after: 0, ...extra })
  const body: TextStyle = { size: look.size, line: single(look.size, look.font) * look.line, before: 0, after: look.after, align: look.align }
  const heading = (size: number, color: string, before: number) => plain(size, { bold: true, before, after: 6, color: hex(color), align: look.align })
  const types: Record<TextType, TextStyle> & { table: { after: number }; grid: { after: number } } = {
    title: heading(look.title, colors.title, 0),
    opening: { ...body, after: 0, color: hex(colors.caption) },
    h1: heading(look.headings[0], look.headingColors[0], 18),
    h: heading(look.headings[1], look.headingColors[1], 14),
    h3: heading(look.headings[2], look.headingColors[2], 10),
    p: { ...body, first: mm(look.indent) },
    li: { ...body, indent: 36, after: 3 },
    check: { ...body, indent: 36, after: 3 },
    quote: { ...body, indent: 36, italic: true, color: hex(colors.caption) },
    callout: { ...body, indent: 18, right: 18 },
    code: plain(9.5, { after: look.after, indent: 9, right: 9, font: 'Courier New' }),
    cell: plain(look.size - 1),
    table: { after: body.after },
    grid: { after: 0 },
  }
  return { look, paper, types, plain, column: paper.width - paper.margins.left - paper.margins.right, height: paper.height - paper.margins.top - paper.margins.bottom - 1 }
}
export type PageSetup = ReturnType<typeof pageSetup>
