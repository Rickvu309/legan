import { extractImages, getDocumentProxy } from 'unpdf'
import type { ExportableDocument } from './docx.ts'
import { pageFormat, type DocxTemplate } from './docxLayout.ts'
import type { Block, Deck, DocumentBody } from './model.ts'

export const SAMPLE: Deck = {
  slides: [
    { id: 's1', layout: 'title', title: 'Báo cáo thẩm định – Phúc An', body: 'Target company\nPrepared for the investment committee\nDraft', notes: '', source: '' },
    { id: 's2', layout: 'action', title: 'Bán lẻ tiện lợi là con đường nhanh nhất', body: 'Lý do một\nLý do hai', notes: 'Nhấn mạnh 320 cửa hàng.', source: 'Nguồn: Legan' },
    { id: 's3', layout: 'section', title: 'Thị trường', body: 'Phần này chứng minh điều gì', notes: '', source: '' },
    {
      id: 's4', layout: 'chart', title: 'Doanh thu tăng đều', body: 'Tăng 18% mỗi năm', notes: '', source: 'Nguồn: BCTC',
      chart: { label: 'Doanh thu, tỷ đồng', unit: '', series: [{ label: '2024', value: 1250 }, { label: '2025', value: 1480 }, { label: '2026E', value: 1720.5 }] },
    },
    { id: 's5', layout: 'twoColumn', title: 'Điểm mạnh và rủi ro', body: '', notes: '', source: '', columns: [{ heading: 'Điểm mạnh', text: 'Một\nHai' }, { heading: 'Rủi ro', text: 'Ba' }] },
    { id: 's6', layout: 'table', title: 'Kết quả so với kế hoạch', body: '', notes: '', source: '', table: { columns: ['Chỉ tiêu', 'Kế hoạch'], rows: [['Doanh thu', '1.480'], ['EBITDA', '148']] } },
    { id: 's7', layout: 'action', title: 'Bố cục cũ giữ lại', body: 'x', notes: '', source: '', chart: { label: 'cũ', unit: '%', series: [] }, columns: [{ heading: 'A', text: '' }] },
  ],
}

export const para = (id: string, text: string): Block => ({ type: 'p', id, text })
export const template = (layout: string, font: string, fields: Record<string, string>, more: Record<string, unknown> = {}): DocxTemplate => ({ layout, format: pageFormat({ font, size: 13, line: 1.3, align: 'justify', ...more }), fields, guidelines: ['confidential'] })

const LETTERS = ['a', 'ă', 'â', 'e', 'ê', 'i', 'o', 'ô', 'ơ', 'u', 'ư', 'y'].flatMap(base => ['', '\u0300', '\u0301', '\u0303', '\u0309', '\u0323'].map(mark => (base + mark).normalize('NFC'))).join('') + 'đ'
export const ALPHABET = LETTERS + LETTERS.toUpperCase()

export const LETTER: ExportableDocument = {
  title: 'Về việc gia hạn hợp đồng thuê kho',
  template: template('cong-van', 'Times New Roman', { parentOrg: 'Tổng công ty Sếu Đồng', org: 'Công ty Kho vận Mây Đồng', number: '12/CV-MĐ', subject: 'gia hạn hợp đồng thuê kho', place: 'Hà Nội', date: '16/12/2026', recipient: 'Công ty Bao bì Sếu Giấy', cc: 'Như trên\nLưu: VT', signerTitle: 'Giám đốc', signer: 'Người Ký Mẫu' }, { size: 14, line: 1.15, indent: 10, margins: { top: 20, bottom: 20, left: 30, right: 15 } }),
  body: [
    para('1', 'Căn cứ hợp đồng thuê kho đã ký, Công ty Kho vận Mây Đồng đề nghị quý công ty xem xét gia hạn thêm mười hai tháng kể từ ngày hết hạn, với các điều kiện giữ nguyên như sau.'),
    { type: 'ol', id: '2', text: 'Diện tích thuê: 1.200 m², tại kho số 3.' },
    { type: 'ol', id: '3', text: 'Giá thuê: 85.000 đồng mỗi mét vuông một tháng, chưa gồm thuế giá trị gia tăng.' },
    para('4', 'Rất mong nhận được phản hồi của quý công ty trước ngày 30 tháng 12 năm 2026.'),
    para('5', ALPHABET),
  ],
}

export const MEMO: ExportableDocument = {
  title: 'Rủi ro khi gia hạn',
  template: template('legal-memo', 'Times New Roman', { to: 'Ban giám đốc', from: 'Phòng pháp chế', date: '16/12/2026', re: 'Gia hạn hợp đồng thuê kho' }, { margins: { top: 25, bottom: 25, left: 30, right: 20 } }),
  body: [
    { type: 'h', id: '1', level: 1, text: 'Kết luận' },
    { type: 'p', id: '2', text: 'Nên gia hạn, với hai điều kiện. Xem điều 7.', html: '<b>Nên gia hạn</b>, với <i>hai điều kiện</i>. Xem <a href="https://example.com/dieu-7?a=1&amp;b=2">điều 7</a>.' },
    { type: 'check', id: '3', done: true, text: 'Đã đọc hợp đồng cũ' },
    { type: 'check', id: '4', done: false, text: 'Chưa hỏi bên cho thuê' },
    { type: 'quote', id: '5', text: 'Bên thuê được ưu tiên gia hạn nếu báo trước ba mươi ngày.' },
    para('6', ALPHABET),
  ],
}

export const ROWS = Array.from({ length: 180 }, (_, i) => [`Hàng số ${i + 1}`, i % 20 === 7 ? 'Kiện này được đóng lại vì thùng cũ đã ướt, và phải kiểm tra thêm một lần trước khi giao cho khách.' : 'Đã kiểm tra', `${(i + 1) * 12}.000`])

export const REPORT: ExportableDocument = {
  title: 'Báo cáo tồn kho quý 4',
  project: 'Kho Bến Sông',
  body: [
    { type: 'h', id: '1', level: 1, text: 'Tóm tắt' },
    para('2', 'Kho còn 180 kiện hàng. Số lượng giảm so với quý trước.'),
    { type: 'callout', id: '3', text: 'Cần kiểm tra lại các kiện ở dãy C.' },
    { type: 'h', id: '4', level: 2, text: 'Danh sách kiện hàng' },
    { type: 'table', id: '5', rows: [['Kiện', 'Tình trạng', 'Giá trị (đồng)'], ...ROWS] },
    { type: 'code', id: '6', text: 'if (kho < 200) {\n  báo("sắp hết")\n}' },
    para('7', ALPHABET),
  ],
}

type Item = { str: string; hasEOL: boolean; transform: number[]; fontName: string }
export type ReadPdf = { pages: string[]; text: string; links: string[]; items: Item[][]; info: Record<string, unknown>; outline: string[] }

export const flat = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()

type PdfPicture = { page: number; width: number; height: number; left: number; bottom: number; wide: number; tall: number; at(x: number, y: number): number[] }

export async function pdfPictures(bytes: Uint8Array): Promise<PdfPicture[]> {
  const pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0, isOffscreenCanvasSupported: false, isImageDecoderSupported: false })
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => (await extractImages(pdf, i + 1)).map(image => ({ ...image, page: i + 1 }))))
  return pages.flat().map(({ page, width, height, data, bounds }) => ({
    page, width, height, left: bounds.x, bottom: bounds.y, wide: bounds.width, tall: bounds.height, at: (x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)],
  }))
}

export async function readPdf(bytes: Uint8Array): Promise<ReadPdf> {
  const pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0, disableFontFace: true, useSystemFonts: false })
  const pages: string[] = []
  const links: string[] = []
  const items: Item[][] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    const found = (await page.getTextContent()).items as Item[]
    items.push(found)
    pages.push(flat(found.map(i => i.str + (i.hasEOL ? '\n' : '')).join('')))
    links.push(...((await page.getAnnotations()) as { url?: string }[]).flatMap(a => (a.url ? [a.url] : [])))
  }
  const outline = ((await pdf.getOutline()) ?? []) as { title: string }[]
  return { pages, text: pages.join(' '), links, items, info: (await pdf.getMetadata()).info as Record<string, unknown>, outline: outline.map(o => o.title) }
}

export const EDITOR: DocumentBody = [
  { id: 'b1', type: 'h', level: 1, text: 'Báo cáo thẩm định' },
  { id: 'b2', type: 'h', text: 'I. Tóm tắt' },
  { id: 'b3', type: 'h', level: 3, text: 'Chi tiết' },
  { id: 'b4', type: 'p', text: 'Doanh thu đạt 1.250 tỷ đồng, tăng 18%.' },
  { id: 'b5', type: 'p', text: 'Đậm, nghiêng, gạch, gạch chân, mã và liên kết.', html: '<b>Đậm</b>, <i>nghiêng</i>, <s>gạch</s>, <u>gạch chân</u>, <code>mã</code> và <a href="https://legan.app/a?b=1&amp;c=2">liên kết</a>.' },
  { id: 'b6', type: 'p', text: 'Dòng một\nDòng hai' },
  { id: 'b7', type: 'p', text: '' },
  { id: 'b8', type: 'li', text: 'Ý thứ nhất' },
  { id: 'b9', type: 'li', text: 'Ý thứ hai', html: '<b>Ý</b> thứ hai' },
  { id: 'b10', type: 'check', done: true, text: 'Đã rà soát' },
  { id: 'b11', type: 'check', done: false, text: '' },
  { id: 'b12', type: 'ol', text: 'Bước một' },
  { id: 'b13', type: 'ol', text: 'Bước hai' },
  { id: 'b14', type: 'quote', text: 'Bảo mật, đặc quyền luật sư và khách hàng.' },
  { id: 'b15', type: 'callout', text: 'Cần đối chiếu bản gốc.' },
  { id: 'b16', type: 'code', text: 'const a = `x`\n  return **a**' },
  { id: 'b17', type: 'table', text: '', rows: [['Rủi ro', 'Mức độ'], ['Mất quyền | gia hạn', 'Cao'], ['', 'Dòng 1\nDòng 2']] },
  { id: 'b18', type: 'issue', ref: 'MKT-1' },
  { id: 'b19', type: 'doc', ref: 'q1 brief/2026' },
  { id: 'b20', type: 'ol', text: 'Danh sách mới' },
]

export const EVERY_BLOCK: DocumentBody = [
  { type: 'h', id: 'a', level: 1, text: 'Báo cáo thuê văn phòng' }, { type: 'p', id: 'b', text: 'Giá * và _ và [x]', html: 'Giá <b>*</b> và _ và [x]' },
  { type: 'li', id: 'c', text: 'Một' }, { type: 'ol', id: 'd', text: 'Hai' }, { type: 'check', id: 'e', done: true, text: 'Ba' }, { type: 'quote', id: 'f', text: 'Trích\ndẫn' }, { type: 'callout', id: 'g', text: 'Lưu ý' },
  { type: 'code', id: 'h', text: 'a = 1\n  b' }, { type: 'table', id: 'i', rows: [['Quý', 'Số | tiền'], ['Q1', '1.250']], cellHtml: [[null, null], ['<i>Q1</i>', null]] }, { type: 'issue', id: 'j', ref: 'MKT-1' }, { type: 'doc', id: 'k', ref: 'doc-1' },
]

export const STEPS: DocumentBody = [
  { type: 'ol', id: 'a', text: 'Lock the door.' }, { type: 'p', id: 'b', text: 'The spare key is at the front desk.' },
  { type: 'ol', id: 'c', text: 'Water the plants.' }, { type: 'ol', id: 'd', text: 'Turn off the lights.' },
]
