const TEXT = 'BT /F 12 Tf 20 100 Td (Rent form) Tj ET'

const PAGE = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 200] /Resources << /Font << /F 4 0 R >> >> >>',
  '<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  `<< /Length ${TEXT.length} >>\nstream\n${TEXT}\nendstream`,
]

function pdfOf(objects: readonly string[], trailer = ''): string {
  let file = '%PDF-1.4\n'
  const starts = objects.map((object, at) => {
    const start = file.length
    file += `${at + 1} 0 obj\n${object}\nendobj\n`
    return `${String(start).padStart(10, '0')} 00000 n \n`
  })
  return `${file}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${trailer} >>\nstartxref\n${file.length}\n%%EOF\n`
}

export const SOUND_PDF: string = pdfOf(PAGE)
export const UNUSUAL_PDFS: Readonly<Record<string, string>> = {
  'words before its first line': `Scanned at the office\n${SOUND_PDF}`,
  'a list of its parts that points to the wrong places': SOUND_PDF.replace(/startxref\n\d+/, 'startxref\n7'),
  'no end': SOUND_PDF.slice(0, SOUND_PDF.indexOf('startxref')),
  'a page without text': pdfOf(PAGE.with(4, '<< /Length 0 >>\nstream\n\nendstream')),
}
export const BROKEN_PDF = '%PDF-1.7 filled'
export const LOCKED_PDF: string = pdfOf(
  [...PAGE, `<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O (${'o'.repeat(32)}) /U (${'u'.repeat(32)}) >>`],
  ` /Encrypt ${PAGE.length + 1} 0 R /ID [<${'00'.repeat(16)}> <${'00'.repeat(16)}>]`,
)
