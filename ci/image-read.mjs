const { EXTRACT_LIMITS, READER_ARGS, extract } = await import(new URL('src/modules/files/extract.ts', `file://${process.cwd()}/`))

const withLimit = `const make = JSON.stringify
const limits = () => {
  const { data_seg_size_bytes: data, core_file_size_blocks: dump, cpu_time_seconds: time } = process.report.getReport().userLimits
  return make([data, dump, time].map(({ soft, hard }) => [soft, hard]))
}
JSON.stringify = answer => make({ ...answer, lines: [...answer.lines, { text: limits() }] })`
READER_ARGS.unshift('--import', `data:text/javascript,${encodeURIComponent(withLimit)}`)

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
const limits = lines.pop()?.text
const data = EXTRACT_LIMITS.dataMb * 1024 * 1024
const seconds = EXTRACT_LIMITS.ms / 1000 * 4

console.log(JSON.stringify({ status, lines, isLimited: limits === JSON.stringify([[data, data], [1, 1], [seconds, seconds + 1]]) }))
process.exit(0)
