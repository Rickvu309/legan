import { createRequire } from 'node:module'
import { join } from 'node:path'

export async function docxFrom(paragraphs) {
  const require = createRequire(join(import.meta.dirname, '../../server/package.json'))
  const { default: JSZip } = await import(require.resolve('jszip'))
  const zip = new JSZip()
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${paragraphs.map(p => `<w:p><w:r><w:t xml:space="preserve">${esc(p)}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`)
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
}

export const SALES_CSV = [
  'month,product,cups,revenue_vnd',
  'January,Oat latte,1840,82800000',
  'January,Cold brew,1210,48400000',
  'February,Oat latte,1610,72450000',
  'February,Cold brew,1390,55600000',
  'March,Oat latte,2290,103050000',
  'March,Cold brew,1720,68800000',
].join('\n') + '\n'
export const NOTES_MD = [
  '# Customer notes, Q1',
  '',
  'Customers at the Nguyen Hue shop asked for a smaller oat latte size in February.',
  'The March "bring a friend" promotion ran for two weeks and doubled weekend visits.',
  'Cold brew sold out on 14 days in March because the shop made only 80 cups a day.',
  'Three regulars said the new pastry case blocks the queue.',
].join('\n') + '\n'
export const TARGETS = [
  'Q1 targets set in December',
  'Revenue target for the quarter: 420 million VND.',
  'Open a second cold brew batch if a day sells out more than 10 times in a month.',
  'Owner: Linh, shop manager.',
]
export const FACTS = [
  { label: 'March as the strongest month', test: t => /march/i.test(t) },
  { label: 'a revenue total or a monthly figure from sales-q1.csv', test: t => /(430|431|171|128|103[.,]?0|82[.,]8|72[.,]45|68[.,]8|55[.,]6|48[.,]4)/.test(t.replace(/\s/g, '')) },
  { label: 'the cold brew sell-outs from customer-notes.md', test: t => /sold out|sell-?out|sells out|14 days/i.test(t) },
  { label: 'the 420 million target from q1-targets.docx', test: t => /420/.test(t) },
]
