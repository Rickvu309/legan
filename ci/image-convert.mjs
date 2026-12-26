import { subscribe } from 'node:diagnostics_channel'
import { readFileSync } from 'node:fs'

const load = name => import(new URL(`src/modules/documents/${name}.ts`, `file://${process.cwd()}/`))
const { exportFile, readReport, writeReport } = await load('convert')
const { CONVERT_LIMITS } = await load('limits')

let converter
subscribe('child_process', ({ process: child }) => { converter = child })

const at = new Date(0).toISOString()
const body = [{ type: 'h', id: 'b1', level: 1, text: 'Doanh thu' }, { type: 'p', id: 'b2', text: 'Tăng đều.' }, { type: 'table', id: 'b3', rows: [['Quý', 'Số'], ['Q1', '12']] }]
const kind = ({ bytes }) => Buffer.from(bytes.subarray(0, 4)).toString('latin1')

const turn = { line: 'results', account: 'image' }
const text = await writeReport(body, turn)
const read = await readReport(text, body, null, turn)
const limits = readFileSync(`/proc/${converter.pid}/limits`, 'utf8')
const limitOf = name => new RegExp(`Max ${name}\\s+(\\S+)\\s+(\\S+)`).exec(limits)?.slice(1).join(' ')
const data = CONVERT_LIMITS.dataMb * 1024 * 1024
const isLimited = limitOf('data size') === `${data} ${data}` && limitOf('core file size') === '1 1'
const word = await exportFile({ op: 'docx', title: 'Doanh thu', body, template: null, at })
const pdf = await exportFile({ op: 'pdf', title: 'Doanh thu', body, template: null, at })
const deck = await exportFile({ op: 'pptx', title: 'Doanh thu', slides: [{ id: 's1', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: 'Q', unit: '%', series: [{ label: 'Q1', value: 12 }] } }], at })

console.log(JSON.stringify({ blocks: read.ok && read.value.length, word: kind(word), powerpoint: kind(deck), pdf: kind(pdf), isLimited }))
process.exit(0)
