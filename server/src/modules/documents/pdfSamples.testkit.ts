import type { DocumentBody } from './model.ts'
import { exportPdf } from './pdf.ts'

type Placed = { x: number; y: number; text: string; spread?: number }

const at = new Date('2027-01-05T02:00:00Z')
const ours = async (title: string, body: DocumentBody) => (await exportPdf({ title, body }, { at })).bytes
const table = (rows: string[][]): DocumentBody => [{ type: 'table', id: '1', rows }]

export function drawn(pages: Placed[][]): Uint8Array {
  const contents = pages.map(page => page.map(({ x, y, text, spread = 0 }) => `BT /F 10 Tf ${spread} Tw ${x} ${y} Td (${text}) Tj ET`).join('\n'))
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, page) => `${4 + page} 0 R`).join(' ')}] /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> >> >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.map((_, page) => `<< /Type /Page /Parent 2 0 R /Contents ${4 + pages.length + page} 0 R >>`),
    ...contents.map(text => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`),
  ]
  let file = '%PDF-1.4\n'
  const starts = objects.map((object, index) => {
    const start = file.length
    file += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${String(start).padStart(10, '0')} 00000 n \n`
  })
  const end = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`
  return new TextEncoder().encode(file)
}

const LEFT = ['The office lease runs for three years', 'and ends in December. The landlord', 'may raise the rent once a year, by no', 'more than five percent, after a letter', 'sent two months before the change.']
const RIGHT = ['Repairs under two million are paid by', 'the tenant. Larger repairs are paid by', 'the landlord within thirty days. Both', 'sides keep a list of what was repaired', 'and who paid for it, with the dates.']

export const SAMPLES: Record<string, () => Promise<Uint8Array>> = {
  'cash book': () => ours('Sổ quỹ tháng 1', table([
    ['Ngày', 'Nội dung', 'Thu', 'Chi'],
    ['05/01/2027', 'Nguyễn Thị Ánh', '12.400.000 đ', ''],
    ['06/01/2027', 'Tiền thuê kho', '', '3.500.000 đ'],
    ['07/01/2027', 'Bán bàn', '900.000 đ', ''],
    ['', 'Cộng', '13.300.000 đ', '3.500.000 đ'],
  ])),
  invoice: () => ours('Hóa đơn 0127', [
    { type: 'p', id: 'a', text: 'Bên mua: Công ty Lúa Nắng. Ngày 05/01/2027.' },
    { type: 'table', id: 'b', rows: [['STT', 'Món', 'Số lượng', 'Đơn giá', 'Thành tiền'], ['1', 'Bàn gỗ', '4', '1.250.000 đ', '5.000.000 đ'], ['2', 'Ghế', '16', '350.000 đ', '5.600.000 đ'], ['', 'Giảm giá', '', '', '-600.000 đ'], ['', 'Tổng', '', '', '10.000.000 đ']] },
    { type: 'p', id: 'c', text: 'Trả trong 15 ngày.' },
  ]),
  'wrapped cells': () => ours('Việc cần làm', table([
    ['Việc', 'Người làm', 'Hạn', 'Ghi chú'],
    ['Gửi báo giá mới cho khách hàng ở Long An và gọi lại sau hai ngày để hỏi ý kiến', 'Nguyễn Thị Ánh', '05/01/2027', ''],
    ['Ký hợp đồng', '', '09/01/2027', 'Cần chữ ký của cả hai bên và một bản dịch tiếng Anh có đóng dấu của công ty'],
  ])),
  'over two pages': () => ours('Sổ quỹ cả năm', table([['Ngày', 'Nội dung', 'Thu', 'Chi'], ...Array.from({ length: 60 }, (_, n) => [`${String(n % 28 + 1).padStart(2, '0')}/01/2027`, `Khoản ${n + 1}`, n % 2 ? '' : `${n + 1}.000.000 đ`, n % 2 ? `${n + 1}.000.000 đ` : ''])])),
  'text to both margins': async () => drawn([[
    { x: 72, y: 760, text: 'The office lease runs for three years and ends in December.', spread: 9 },
    { x: 72, y: 746, text: 'The landlord may raise the rent once a year.', spread: 21 },
    { x: 72, y: 732, text: 'A letter is sent two months before the change is made.', spread: 13 },
    { x: 72, y: 718, text: 'Both sides sign it.' },
  ]]),
  'two text columns': async () => drawn([[...LEFT.map((text, n) => ({ x: 60, y: 760 - n * 14, text })), ...RIGHT.map((text, n) => ({ x: 320, y: 760 - n * 14, text }))]]),
  'two text columns, line by line': async () => drawn([LEFT.flatMap((text, n) => [{ x: 60, y: 760 - n * 14, text }, { x: 320, y: 760 - n * 14, text: RIGHT[n] ?? '' }])]),
}
