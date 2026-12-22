import type { HouseLook, LayoutNumbering, TemplateFormats } from '../../../../../shared/index.ts'

export const HOUSE_LOOK: HouseLook = {
  paper: 'A4',
  width: 210,
  height: 297,
  margins: { top: 25.4, bottom: 25.4, left: 25.4, right: 25.4, header: 12.7, footer: 12.7 },
  font: 'Arial',
  size: 11,
  line: 1.15,
  after: 8,
  title: 21,
  headings: [16, 14, 12],
  pageNumber: { place: 'footer', firstPage: true, size: 9, color: '62666D' },
}

const A4 = { paper: 'A4', width: 210, height: 297 } as const

export const TEMPLATE_FORMATS: TemplateFormats = {
  'cong-van': { ...A4, margins: { top: 20, bottom: 20, left: 30, right: 15 }, font: 'Times New Roman', size: 14, line: 1.15, indent: 10, after: 6, align: 'justify' },
  'legal-memo': { ...A4, margins: { top: 25, bottom: 25, left: 30, right: 20 }, font: 'Times New Roman', size: 13, line: 1.3, indent: 0, after: 6, align: 'justify' },
  'consulting-memo': { ...A4, margins: { top: 20, bottom: 20, left: 20, right: 20 }, font: 'Arial', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' },
  blank: { ...A4, margins: { top: 25, bottom: 25, left: 25, right: 25 }, font: 'Arial', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' },
}

export const LAYOUT_NUMBERING: LayoutNumbering = {
  'cong-van': { place: 'header', firstPage: false },
  'legal-memo': { place: 'footer', firstPage: true },
  'consulting-memo': { place: 'footer', firstPage: true },
  plain: { place: 'footer', firstPage: true },
}
