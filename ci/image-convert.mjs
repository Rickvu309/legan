const load = name => import(new URL(`src/modules/documents/${name}.ts`, `file://${process.cwd()}/`))
const { CONVERTER_ARGS, exportFile, readReport, writeReport } = await load('convert')
const { CONVERT_LIMITS } = await load('limits')
CONVERT_LIMITS.spareMs = 0

const at = new Date(0).toISOString()
const body = [{ type: 'h', id: 'b1', level: 1, text: 'Doanh thu' }, { type: 'p', id: 'b2', text: 'Tăng đều.' }, { type: 'table', id: 'b3', rows: [['Quý', 'Số'], ['Q1', '12']] }]
const kind = ({ bytes }) => Buffer.from(bytes.subarray(0, 4)).toString('latin1')

const turn = { line: 'results', account: 'image' }
const text = await writeReport(body, turn)
const read = await readReport(text, body, null, turn)
const withLimits = `const make = JSON.stringify
JSON.stringify = reply => {
  const { data_seg_size_bytes: data, core_file_size_blocks: dump, cpu_time_seconds: time } = process.report.getReport().userLimits
  return make({ ...reply, texts: [make([data, dump, time].map(({ soft, hard }) => [soft, hard]))] })
}`
CONVERTER_ARGS.unshift('--import', `data:text/javascript,${encodeURIComponent(withLimits)}`)
const limits = await writeReport(body, turn)
CONVERTER_ARGS.splice(0, 2)
const data = CONVERT_LIMITS.dataMb * 1024 * 1024
const seconds = CONVERT_LIMITS.ms / 1000 * 4
const isLimited = limits === JSON.stringify([[data, data], [1, 1], [seconds, seconds + 1]])
const word = await exportFile({ op: 'docx', title: 'Doanh thu', body, template: null, at })
const pdf = await exportFile({ op: 'pdf', title: 'Doanh thu', body, template: null, at })
const deck = await exportFile({ op: 'pptx', title: 'Doanh thu', slides: [{ id: 's1', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: 'Q', unit: '%', series: [{ label: 'Q1', value: 12 }] } }], at })

console.log(JSON.stringify({ blocks: read.ok && read.value.length, word: kind(word), powerpoint: kind(deck), pdf: kind(pdf), isLimited, isBuilt: CONVERTER_ARGS.at(-1).endsWith('/convert-process.built.js') }))
process.exit(0)
