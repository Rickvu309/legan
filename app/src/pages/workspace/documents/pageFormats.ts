import type { HouseLook, LayoutNumbering, TemplateFormats } from '../../../../../shared/index.ts'

export const HOUSE_LOOK: HouseLook = {
  paper: 'A4',
  width: 210,
  height: 297,
  margins: { top: 25, bottom: 25, left: 25, right: 25, header: 12.7, footer: 12.7 },
  font: 'Calibri',
  headingColors: ['0E4A2E', '0E4A2E', '173117'],
  colors: { body: '2F2F31', title: '173117', caption: '5C5C5E', rule: 'CCD3CE', tableHead: { fill: 'EEF2EA', text: '173117' }, link: '0E4A2E', accent: '0E4A2E', panel: 'F7F7F4' },
  size: 11,
  line: 1.2,
  after: 6,
  title: 26,
  headings: [18, 14, 12],
  cover: { fromWords: 800, fromHeadings: 2 },
  pageNumber: { place: 'footer', firstPage: true, size: 9, color: '5C5C5E' },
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
