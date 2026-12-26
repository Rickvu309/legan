import { subscribe } from 'node:diagnostics_channel'
import { readFileSync } from 'node:fs'

const { EXTRACT_LIMITS, extract } = await import(new URL('src/modules/files/extract.ts', `file://${process.cwd()}/`))

let reader
subscribe('child_process', ({ process: child }) => { reader = child })

const content = 'BT /F1 12 Tf 50 700 Td (Rent goes up in May) Tj ET'
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
]
const pdf = `%PDF-1.4\n${objects.map((object, i) => `${i + 1} 0 obj\n${object}\nendobj\n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF\n`

const { status, lines } = await extract('pdf', Buffer.from(pdf))
const limitMb = Number(/Max data size\s+(\d+)/.exec(readFileSync(`/proc/${reader.pid}/limits`, 'utf8'))[1]) / 1024 / 1024

console.log(JSON.stringify({ status, lines, isLimited: limitMb === EXTRACT_LIMITS.dataMb }))
process.exit(0)
